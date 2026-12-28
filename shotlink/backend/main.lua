local bit = require("bit")
local ffi = require("ffi")
local http = require("http")
local json = require("json")
local logger = require("logger")
local millennium = require("millennium")
local utils = require("utils")

-- io.open cannot open paths with Arabic or other non-ANSI letters, _wfopen can
ffi.cdef[[
int MultiByteToWideChar(unsigned int cp, unsigned long flags, const char* s, int n, wchar_t* w, int wn);
void* _wfopen(const wchar_t* path, const wchar_t* mode);
void* _wfsopen(const wchar_t* path, const wchar_t* mode, int share);
int _fseeki64(void* f, long long offset, int origin);
size_t fread(void* buffer, size_t size, size_t count, void* f);
size_t fwrite(const char* buffer, size_t size, size_t count, void* f);
int ferror(void* f);
int fclose(void* f);
int MoveFileExW(const wchar_t* from, const wchar_t* to, unsigned long flags);
int DeleteFileW(const wchar_t* path);
unsigned long GetFileAttributesW(const wchar_t* path);
typedef struct {
    unsigned long attributes, created[2], accessed[2], written[2], sizeHigh, sizeLow, reserved[2];
    wchar_t name[260], shortName[14];
} SHOTLINK_FILE;
void* FindFirstFileW(const wchar_t* pattern, SHOTLINK_FILE* found);
int FindNextFileW(void* search, SHOTLINK_FILE* found);
int FindClose(void* search);
void GetSystemTimeAsFileTime(unsigned long* time);
int WideCharToMultiByte(unsigned int cp, unsigned long flags, const wchar_t* w, int wn, char* s, int n, const char* fallback, int* used);
long BCryptHash(void* alg, void* secret, unsigned long secretSize, const char* data, unsigned long size, unsigned char* out, unsigned long outSize);
long BCryptImportKeyPair(void* alg, void* import, const wchar_t* type, void** key, const char* blob, unsigned long size, unsigned long flags);
long BCryptVerifySignature(void* key, void* padding, const unsigned char* hash, unsigned long hashSize, const char* sig, unsigned long sigSize, unsigned long flags);
long BCryptDestroyKey(void* key);
int GetKeyboardLayoutList(int n, void** list);
]]
local crt = ffi.load("msvcrt")
local bcrypt = ffi.load("bcrypt")
local user32 = ffi.load("user32")
local CHUNK = 3 * 1024 * 1024 -- divisible by 3, and its base64 fits Millennium's 8 MB reply limit

local function wide(text)
    local n = ffi.C.MultiByteToWideChar(65001, 0, text, -1, nil, 0)
    local buffer = ffi.new("wchar_t[?]", n + 1) -- zero-filled, so always terminated
    ffi.C.MultiByteToWideChar(65001, 0, text, -1, buffer, n)
    return buffer
end

-- Millennium 3.10.0 ends the plugin on an error inside its JSON module, even within pcall,
-- so only the flat {"name":"text","name":1} that our page sends reaches it.
local function arguments(payload)
    if type(payload) ~= "string" then return end
    local rest = payload:gsub('\\["\\bfnrt]', "."):gsub("\\u00%x%x", "."):gsub('"[^"\\]*"', "s"):match("^{(.*)}$")
    if not rest then return end
    for field in (rest .. ","):gmatch("(.-),") do
        if field ~= "s:s" and not tonumber(field:match("^s:(%-?%d[%d.e+-]*)$") or "") then return end
    end
    return json.decode(payload)
end

-- base64 of one part of a file, "" when it cannot be opened or the offset is at its end
local function read_part(path, offset)
    local file = crt._wfsopen(wide(path), wide("rb"), 0x20) -- fails while another program is still writing it
    if file == nil then return "" end
    local buffer = ffi.new("uint8_t[?]", CHUNK)
    local size = 0
    if crt._fseeki64(file, offset, 0) == 0 then
        size = tonumber(crt.fread(buffer, 1, CHUNK, file))
    end
    crt.fclose(file)
    if size == 0 then return "" end
    return utils.base64_encode(ffi.string(buffer, size))
end

-- base64 of one part of a PNG, "" when the file is missing or the offset is at its end
function read_png(payload)
    local args = arguments(payload)
    if not args or type(args.path) ~= "string" or type(args.offset) ~= "number" or args.offset < 0 then return "" end
    -- only Steam's own copies on a drive, never a network address: <game>_<date>_<number>.png
    if args.path:find("%z") or not args.path:match("^%a:[\\/]") or not args.path:match("[\\/]%d+_%d+_%d+%.png$") then return "" end
    return read_part(args.path, args.offset)
end

-- Pictures of games outside Steam, from the folder chosen on the settings page.
local PICTURES = { png = true, jpg = true, jpeg = true, webp = true }

local function is_folder(path)
    if type(path) ~= "string" or path:find("%z") or path:find("%.%.[\\/]") or not path:match("^%a:[\\/][^\\/]") then return false end
    local attributes = ffi.C.GetFileAttributesW(wide(path))
    return attributes ~= 0xFFFFFFFF and bit.band(attributes, 16) ~= 0
end

local function unix_ms(time) -- Windows counts 100 ns steps from 1601
    return math.floor((tonumber(time[1]) * 4294967296 + tonumber(time[0])) / 10000) - 11644473600000
end

local function utf8(name)
    local n = ffi.C.WideCharToMultiByte(65001, 0, name, -1, nil, 0, nil, nil)
    local buffer = ffi.new("char[?]", n + 1)
    ffi.C.WideCharToMultiByte(65001, 0, name, -1, buffer, n, nil, nil)
    return ffi.string(buffer)
end

-- Pictures made after since (ms): "<until>;<written>|<created>|<name in hex>;...", or "missing". The next call continues at until.
-- until lies 3 s back, so a picture that is still being written is left for the next call.
function new_pictures(payload)
    local args = arguments(payload)
    if not args or type(args.since) ~= "number" or not is_folder(args.folder) then return "missing" end
    local now = ffi.new("unsigned long[2]")
    ffi.C.GetSystemTimeAsFileTime(now)
    local till = unix_ms(now) - 3000
    local found, result = ffi.new("SHOTLINK_FILE"), { ("%.0f"):format(till) }
    local function scan(inside, depth)
        local folders = {}
        local search = ffi.C.FindFirstFileW(wide(args.folder .. "\\" .. inside .. "*"), found)
        if search == ffi.cast("void*", -1) then return end
        repeat
            local name = utf8(found.name)
            if bit.band(tonumber(found.attributes), 16) ~= 0 then
                local tag = tonumber(found.reserved[0]) -- links and junctions lead out of the chosen folder
                local link = bit.band(tonumber(found.attributes), 0x400) ~= 0 and (tag == 0xA0000003 or tag == 0xA000000C)
                if name ~= "." and name ~= ".." and not link then folders[#folders + 1] = inside .. name .. "\\" end
            elseif PICTURES[(name:match("%.(%w+)$") or ""):lower()] then
                local written, created = unix_ms(found.written), unix_ms(found.created)
                -- written long after its creation: an old picture that was edited
                if written > args.since and written <= till and written - created < 60000 then
                    local hex = (inside .. name):gsub(".", function(c) return ("%02x"):format(c:byte()) end)
                    result[#result + 1] = ("%.0f|%.0f|%s"):format(written, created, hex)
                end
            end
        until ffi.C.FindNextFileW(search, found) == 0
        ffi.C.FindClose(search)
        if depth < 2 then for _, folder in ipairs(folders) do scan(folder, depth + 1) end end -- some programs make one per game
    end
    scan("", 0)
    return table.concat(result, ";")
end

-- like read_png; "!gone" when the picture was deleted or another one has taken its place
function read_picture(payload)
    local args = arguments(payload)
    if not args or type(args.name) ~= "string" or type(args.offset) ~= "number" or args.offset < 0 or type(args.created) ~= "number" then return "" end
    if #args.name % 2 ~= 0 or args.name:find("[^0-9a-f]") or not is_folder(args.folder) then return "" end
    local name = args.name:gsub("..", function(pair) return string.char(tonumber(pair, 16)) end)
    if name:find("[%z:/*?]") or ("\\" .. name):find("\\%.%.\\") or not PICTURES[(name:match("%.(%w+)$") or ""):lower()] then return "" end
    local path = args.folder .. "\\" .. name
    local found = ffi.new("SHOTLINK_FILE")
    local search = ffi.C.FindFirstFileW(wide(path), found)
    if search == ffi.cast("void*", -1) then return "!gone" end
    ffi.C.FindClose(search)
    local created = unix_ms(found.created)
    if math.floor(created / 1000) ~= args.created or unix_ms(found.written) - created >= 60000 then return "!gone" end
    return read_part(path, args.offset)
end

-- like read_png, for one picture the user picked by hand; any age, but only pictures and only from a drive
function read_chosen(payload)
    local args = arguments(payload)
    if not args or type(args.path) ~= "string" or type(args.offset) ~= "number" or args.offset < 0 then return "" end
    if args.path:find("%z") or not args.path:match("^%a:[\\/][^:]+$") or not PICTURES[(args.path:match("%.(%w+)$") or ""):lower()] then return "" end
    return read_part(args.path, args.offset)
end

-- called from the frontend so results end up in millennium/logs/shotlink_log.log
function log_line(text)
    logger:info((tostring(text):gsub("[\r\n]+", " ")))
    return true
end

-- Steam has no Arabic interface, so an Arabic keyboard in Windows decides the language of our notices.
function notice_language()
    local list = ffi.new("void*[64]")
    for i = 0, user32.GetKeyboardLayoutList(64, list) - 1 do
        if tonumber(ffi.cast("uintptr_t", list[i]) % 1024) == 1 then return "ar" end -- primary language 1 is Arabic
    end
    return "en"
end

-- Updates. Only packages signed with our private key are accepted, so neither a stolen GitHub
-- account nor another caller of these functions can make Shotlink install something else.
local UPDATE_URL = "https://raw.githubusercontent.com/Ramix31/shotlink/main/update.pkg"
local FILES = { "backend/main.lua", ".millennium/Dist/index.js", "plugin.json" } -- plugin.json last: it holds the version
local MODULUS = "a860a589c27bee12e4c1f68bf2a83f195ec0ed9570d84c2cb31e5fa5cdecd900e01294614e589c1845aeea8973025568beba1f65b15fbfd73f163bd74153f4df6c566bba7e5013111fc9f5f9ece36480351535806823a5bb0eee6b2c6f3cd891757963a6275bf67ff13032a2772c77fb09bb05ca314ca4bb7c2d4869dff97d5001a1fedbe384190f245b89ee776ab907c28c72430b14913615cb91f67a0b5ebda60ad77ecd7f8d2da2adad58edcedb13f08fe4ed0b9c45f7888c1d619473a418691cc598bc610329334a3da43e4cd592810f9c4f294fdd1075f59d9a8acca4f0cc8e89c2626b85a39f4481b740c97d61dc17ed7bdcded8808c98db758ecfec57380ab0ee3eab4c065c4b6f6a7a27ab92686af69276d075b6fd84e640c851cc8575a502d5944902ff9abd06ee9b5b2e743a7c909f46298d03ec0ed8899fcd2d3afcc45cdeaf23ae229d4855c325d5f5f4c5c9e7c12844eb249a7ab66b2f0732747b49f4d7f143c4e8e810e004e8a6254e89899444b719d88dfa326026fdc17455"
local pending

local function from_hex(text)
    return (text:gsub("..", function(pair) return string.char(tonumber(pair, 16)) end))
end

local function signed_by_us(text, signature)
    if type(signature) ~= "string" or #signature ~= 768 or signature:find("[^0-9a-f]") then return false end
    local sha256, rsa = ffi.cast("void*", 0x41), ffi.cast("void*", 0xe1) -- Windows' built-in algorithm handles
    local hash = ffi.new("unsigned char[32]")
    if bcrypt.BCryptHash(sha256, nil, 0, text, #text, hash, 32) ~= 0 then return false end
    local header = ffi.string(ffi.new("unsigned int[6]", { 0x31415352, 3072, 3, 384, 0, 0 }), 24)
    local blob, key = header .. "\1\0\1" .. from_hex(MODULUS), ffi.new("void*[1]")
    if bcrypt.BCryptImportKeyPair(rsa, nil, wide("RSAPUBLICBLOB"), key, blob, #blob, 0) ~= 0 then return false end
    local name = wide("SHA256")
    local padding = ffi.new("const wchar_t*[1]", name)
    local status = bcrypt.BCryptVerifySignature(key[0], padding, hash, 32, from_hex(signature), 384, 2)
    bcrypt.BCryptDestroyKey(key[0])
    return status == 0
end

local function plugin_file(name)
    return millennium.get_install_path() .. "/plugins/shotlink/" .. name
end

local function read_file(path)
    local file = crt._wfopen(wide(path), wide("rb"))
    assert(file ~= nil, "cannot read " .. path)
    local buffer, parts = ffi.new("uint8_t[?]", 65536), {}
    repeat
        local size = tonumber(crt.fread(buffer, 1, 65536, file))
        parts[#parts + 1] = ffi.string(buffer, size)
    until size == 0
    local failed = crt.ferror(file) ~= 0
    crt.fclose(file)
    assert(not failed, "cannot read " .. path)
    return table.concat(parts)
end

local function write_file(path, data)
    local file = crt._wfopen(wide(path), wide("wb"))
    assert(file ~= nil, "cannot write " .. path)
    local written = tonumber(crt.fwrite(data, 1, #data, file))
    assert(crt.fclose(file) == 0 and written == #data and read_file(path) == data, "cannot write " .. path)
end

local function move_file(from, to)
    return ffi.C.MoveFileExW(wide(from), wide(to), 9) ~= 0 -- replace existing, write through
end

-- The list of unsent screenshots, written by the frontend. Outside the plugin folder, which the installer replaces.
local function queue_file()
    return millennium.get_install_path() .. "/config/shotlink-queue.txt"
end

function load_queue()
    if ffi.C.GetFileAttributesW(wide(queue_file())) == 0xFFFFFFFF then return "" end -- no file before the first screenshot
    local ok, text = pcall(read_file, queue_file())
    return ok and text or "error" -- locked for a moment, not empty
end

function save_queue(text)
    if type(text) ~= "string" or #text > 2000000 or text:find("[^%w|;._-]") then return "refused" end
    local ok, problem = pcall(function()
        write_file(queue_file() .. ".new", text) -- then swapped in, so a crash never leaves half a list
        assert(move_file(queue_file() .. ".new", queue_file()), "cannot replace the waiting list")
    end)
    if not ok then logger:info(tostring(problem)) end
    return ok and "ok" or "failed"
end

local function installed_version()
    return assert(read_file(plugin_file("plugin.json")):match('"version"%s*:%s*"(%d+%.%d+%.%d+)"'), "no version")
end

local function newer(a, b)
    local a1, a2, a3 = a:match("^(%d+)%.(%d+)%.(%d+)$")
    local b1, b2, b3 = b:match("^(%d+)%.(%d+)%.(%d+)$")
    assert(a1 and b1, "bad version")
    a1, a2, a3, b1, b2, b3 = tonumber(a1), tonumber(a2), tonumber(a3), tonumber(b1), tonumber(b2), tonumber(b3)
    if a1 ~= b1 then return a1 > b1 end
    if a2 ~= b2 then return a2 > b2 end
    return a3 > b3
end

local function find_update()
    pending = nil
    local reply, problem = http.get(UPDATE_URL, { timeout = 15, verify_ssl = true, follow_redirects = false })
    assert(reply, problem)
    assert(reply.status == 200, "HTTP " .. tostring(reply.status))
    assert(#reply.body < 2000000, "too large")
    -- first line: signature, the rest: JSON. Malformed JSON crashes Millennium's Lua host (3.10.0),
    -- so nothing is parsed before the signature shows that it is ours.
    local signature, payload = reply.body:match("^(%x+)\n(.+)$")
    assert(signature and signed_by_us(payload, signature), "bad signature")
    local package = json.decode(payload)
    assert(type(package) == "table" and package.id == "shotlink", "wrong plugin")
    assert(type(package.files) == "table" and type(package.version) == "string", "incomplete")
    for _, name in ipairs(FILES) do assert(type(package.files[name]) == "string" and #package.files[name] > 20, "incomplete") end
    assert(package.files["plugin.json"]:find('"version": "' .. package.version .. '"', 1, true), "version mismatch")
    if newer(package.version, installed_version()) then pending = package end
end

-- the version that can be installed, or ""
function check_update()
    local ok, problem = pcall(find_update)
    if not ok then logger:info("update check: " .. tostring(problem)) end
    return pending and pending.version or ""
end

-- installs what check_update found; "ok" or "failed"
function install_update()
    if not pending then return "failed" end
    local swapped, keep = {}, false
    local ok, problem = pcall(function()
        assert(newer(pending.version, installed_version()), "already installed")
        -- everything is on disk before the first swap, so the swaps and the way back are only renames
        for _, name in ipairs(FILES) do
            local path = plugin_file(name)
            write_file(path .. ".old", read_file(path))
            write_file(path .. ".new", pending.files[name])
        end
        for _, name in ipairs(FILES) do
            local path = plugin_file(name)
            assert(move_file(path .. ".new", path), "cannot replace " .. path)
            swapped[#swapped + 1] = path
        end
    end)
    if ok then
        logger:info("updated to " .. pending.version)
        pending = nil
    else
        logger:info("update failed: " .. tostring(problem))
        for _, path in ipairs(swapped) do
            if not move_file(path .. ".old", path) then
                logger:info("could not restore " .. path .. ", its copy is the .old file")
                keep = true
            end
        end
    end
    if keep then return "failed" end
    for _, name in ipairs(FILES) do
        ffi.C.DeleteFileW(wide(plugin_file(name) .. ".old"))
        ffi.C.DeleteFileW(wide(plugin_file(name) .. ".new"))
    end
    return ok and "ok" or "failed"
end

return {
    on_load = function() millennium.ready() end,
    on_unload = function() end,
    on_frontend_loaded = function() end,
}
