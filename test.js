const assert = require("node:assert/strict");
const { test } = require("node:test");
const vm = require("node:vm");
const source = require("node:fs").readFileSync("shotlink/.millennium/Dist/index.js", "utf8");

// Mount each function component once and keep its rendered text live.
let mounted;
const React = {
  createElement(type, props, ...children) {
    if (type === "span") return children[0];
    if (type === "div") return children;
    if (typeof type === "string") return { type, ...props, children, child: children[0] };
    const node = {
      state: [],
      redraw() {
        node.index = 0;
        mounted = node;
        node.text = type(props ?? {});
        mounted = null;
      },
    };
    if (props) node.redraw(); // The sidebar mounts its content only when opened.
    return node;
  },
  useState(initial) {
    const node = mounted, i = node.index++;
    if (!(i in node.state)) node.state[i] = initial;
    return [node.state[i], value => { node.state[i] = value; node.redraw(); }];
  },
  useEffect(effect) {
    if (!("cleanup" in mounted)) mounted.cleanup = effect();
  },
};

const folder = "C:\\Pictures";
function setup(mode, disk = { text: "" }, library = []) {
  let now = disk.now ?? 10000, notify;
  // Steam assigns fresh handles on startup. Only the photo metadata survives.
  const shots = library.map((photo, i) => ({ ...photo, hHandle: photo.handle ?? 100 + i }));
  const lookup = (game, id) => shots.find(p => p.strGameID === game && p.hHandle === id);
  const timers = new Set();
  const s = { mode, owner: "101", disk, library, beforeUpload: [], attempts: [], commits: [], notices: [], checks: [], installs: 0 };
  const pictures = disk.pictures ??= new Map();
  // made: when the file was created; time: when it was last written
  s.picture = (name = "game.jpg", path = folder, made = now) => pictures.set((path + "/" + name).replace(/\//g, "\\"), { time: now, made });
  s.restart = (mode, elapsed = 0) => setup(mode, { ...disk, now: now + elapsed }, library);
  s.folderCalls = [];
  s.names = [];
  s.logs = [];
  s.restarts = [];
  s.urls = [];
  s.now = () => now;
  s.gameIds = [];
  function schedule(fn, delay = 0) {
    const timer = { fn, at: now + delay };
    timers.add(timer);
    return timer;
  }
  s.tick = async ms => {
    const end = now + ms;
    // Drain promise chains between timer callbacks, including VM microtasks.
    for (let i = 0; i < 500; i++) {
      await new Promise(resolve => setImmediate(resolve));
      const next = [...timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) { now = end; return; }
      timers.delete(next);
      now = next.at;
      next.fn();
    }
    assert.fail("timer loop");
  };
  s.shot = (game = "1") => {
    const id = library.length + 1;
    const photo = { strGameID: game, nCreated: Math.floor(now / 1000), name: id + ".jpg" };
    library.push(photo);
    const details = { ...photo, hHandle: id };
    shots.push(details);
    return notify({ strOperation: "written", details });
  };
  s.apps = [{ gameid: 1, display_name: "One", rt_last_time_played: 10 }];
  s.reads = 0;
  async function config(method, plugin, key, value) {
    assert.equal(plugin, "shotlink");
    if (key === "folder") {
      if (method === "get") {
        if (disk.slowFolder) await new Promise(resolve => schedule(resolve, disk.slowFolder));
        return disk.folder;
      }
      if (s.failFolder > 0) { s.failFolder--; throw Error("config failed"); }
      disk.folder = value;
      return;
    }
    assert.equal(key, "excluded");
    if (method === "get") s.reads++;
    if (disk[method] === "hang") return new Promise(() => {});
    if (disk[method] === "fail") throw Error("config failed");
    if (method === "get") return disk.excluded;
    disk.excluded = value;
  }
  const context = {
    appStore: { allApps: s.apps },
    location: { hostname: "steamloopback.host" }, document: { cookie: "sessionid=test" },
    URL, Blob, FormData, TextDecoder, TextEncoder, atob, createImageBitmap: async file => {
      const at = s.names.indexOf(Buffer.from(await file.arrayBuffer()).toString()); // tells the outside pictures apart
      return { width: 1000 + at, height: 1, close() {} };
    }, AbortSignal: { timeout() {} },
    Date: class extends Date { static now() { return now; } }, performance: { now: () => now },
    setTimeout: schedule, clearTimeout: timer => timers.delete(timer),
    SteamUIStore: { RunningApps: s.running = [] },
    setInterval(fn, delay) { // only the wait for a game to close, not start() or the 12 h update check
      const id = {};
      const again = () => { id.timer = schedule(() => { again(); fn(); }, delay); };
      if (delay === 5000 || delay === 2000 && s.buttons || delay > 1e7 && mode === "update") again();
      return id;
    },
    clearInterval: id => timers.delete(id?.timer),
    App: { GetCurrentUser: () => ({ strSteamID: s.owner, bIsLimited: s.mode === "limited" }) },
    SteamClient: {
      User: { StartRestart: flag => s.restarts.push(flag) },
      System: { OpenInSystemBrowser: url => s.urls.push(url), async OpenFileDialog(options) {
        s.dialog = options;
        if (s.pick instanceof Error) throw s.pick;
        return s.pick;
      } },
      GameSessions: { RegisterForScreenshotNotification(fn) { notify = fn; } },
      Apps: { RegisterForAppDetails(id, done) {
        s.checks.push(id);
        done({ bDisableUserMediaUpload: s.mode === "blocked" });
      } },
      Auth: { GetLocalHostname: () => "test" },
      Screenshots: {
        GetAllAppsLocalScreenshotsCount: () => shots.length,
        GetAllAppsLocalScreenshotsRange: (first, last) => shots.slice(first, last + 1),
        GetLocalScreenshotByHandle: (game, id) => ({ strUrl: "/" + lookup(game, id).name, nWidth: 1, nHeight: 1 }),
        GetLocalScreenshotPath: (game, id) => "/shots/" + lookup(game, id).name,
      },
    },
    Millennium: { callServerMethod(_, method, args) {
      if (method === "log_line") return s.logs.push(args.text);
      if (method === "read_chosen") {
        const { path, offset } = JSON.parse(args.payload);
        if (!pictures.has(path) || offset) return '""';
        const name = path.split("\\").at(-1);
        s.names.push(name);
        return JSON.stringify((s.content ? Buffer.from(s.content, "latin1") : Buffer.from(name)).toString("base64"));
      }
      if (method === "new_pictures" || method === "read_picture") {
        const { folder, since, name, created } = JSON.parse(args.payload);
        s.folderCalls.push(method);
        const prefix = folder + "\\";
        if (method === "read_picture") {
          if (s.mode === "unreadable") throw Error("unreadable");
          const found = pictures.get(prefix + Buffer.from(name, "hex").toString());
          if (!found || Math.floor(found.made / 1000) !== created) return '"!gone"';
          s.names.push(Buffer.from(name, "hex").toString());
          return JSON.stringify(Buffer.from(s.names.at(-1)).toString("base64"));
        }
        if (s.missing === true || s.missing === folder) return '"missing"';
        const until = now - 3000, result = [until];
        for (const [path, { time, made }] of pictures) {
          if (path.startsWith(prefix) && time > since && time <= until)
            result.push(time + "|" + made + "|" + Buffer.from(path.slice(prefix.length)).toString("hex"));
        }
        return JSON.stringify(result.join(";"));
      }
      if (method === "load_queue") {
        if (disk.loadFailures > 0) { disk.loadFailures--; throw Error("load failed"); }
        if (disk.locked > 0) { disk.locked--; return '"error"'; }
        return JSON.stringify(disk.text);
      }
      if (method === "save_queue") {
        if (disk.saveFails) return '"failed"';
        disk.text = args.text;
        if (s.onSave) return Promise.resolve(s.onSave(args.text)).then(() => '"ok"');
        return '"ok"';
      }
      if (method === "check_update") s.updateChecks = (s.updateChecks ?? 0) + 1;
      if (method === "check_update") return s.mode === "update" ? "2.0.0" : "";
      if (method === "notice_language") return disk.language ?? "en";
      if (method === "install_update") { s.installs++; return s.failInstall ? "failed" : "ok"; }
    } },
    MILLENNIUM_API: {
      toaster: { toast: notice => s.notices.push(notice) },
      Field: "Field", Dropdown: "Dropdown", DialogButton: "DialogButton",
      pluginConfig: disk.legacy ? undefined : {
        get: (...args) => config("get", ...args),
        set: (...args) => config("set", ...args),
      },
    },
    SP_REACT: React,
    async fetch(url, { method, body }) {
      if (url instanceof URL) return { ok: true, arrayBuffer: () => s.mode === "big" ? { byteLength: 110000000 } : s.file ?? new ArrayBuffer(3) };
      if (method === "PUT") { s.uploaded = Buffer.from(await body.arrayBuffer()).toString("latin1"); await s.duringUpload?.(); return { ok: true }; }
      const sent = body.get("file_name").replace(/^\d+_/, ""), at = body.get("file_image_width") - 1000;
      if (at >= 0) assert.match(sent, /^picture\.\w+$/); // its own name may hold a window title
      const name = s.names[at] ?? sent;
      if (url.includes("/beginfileupload/")) {
        s.beforeUpload.push(disk.text);
        s.sent = [sent, body.get("file_type"), Number(body.get("file_size"))];
        s.attempts.push(name);
        if (s.mode === "offline") throw Error("offline");
        return { ok: true, json: async () => ({ result: {
          request_headers: [], use_https: true, url_host: "fake.invalid", url_path: "/",
        } }) };
      }
      if (body.get("success") === "0") return { ok: true, json: async () => ({}) }; // tells Steam to drop the upload
      s.gameIds.push(body.get("content_game_id"));
      s.commits.push(name);
      if (s.mode === "pending") return new Promise(() => {});
      if (s.mode === "unsure") throw Error("lost reply");
      return { ok: true, json: async () => ({ success: s.mode === "refused" ? 0 : 1 }) };
    },
  };
  context.document.createElement = () => ({
    getContext: () => ({ drawImage() { if (s.badCanvas) throw Error("canvas failed"); } }),
    toDataURL: () => "data:image/jpeg;base64,AQID",
    toBlob: (done, type) => done(s.badPng ? null : new Blob(["pixels as " + type], { type })),
  });
  s.desktop = () => {
    s.buttons = [];
    s.windows = [];
    const bar = {
      querySelector: selector => s.buttons.find(b => "#" + b.id === selector),
      prepend: button => s.buttons.unshift(button),
    };
    const steam = { document: {
      querySelector: selector => selector === ".controls" && bar,
      createElement: () => ({ style: {}, setAttribute() {}, addEventListener(event, fn) { this[event] = fn; } }),
    } };
    context.g_PopupManager = { GetExistingPopup: () => ({ m_popup: steam }) };
    Object.assign(context.MILLENNIUM_API, {
      findClassModule(match) {
        const classes = { TitleBarControls: "controls", AccountMenu: "menu" };
        return match(classes) && classes;
      },
      ModalRoot: "ModalRoot",
      showModal(node) {
        node.redraw();
        s.windows.push(node);
        return { Close() { s.windows.splice(s.windows.indexOf(node), 1); } };
      },
    });
  };
  s.windowPage = () => s.windows.at(-1).text.children.flat(Infinity).find(child => child?.redraw);
  s.latest = () => {
    const section = s.windowPage().text.find(row => row.key === "latest");
    return section.children.flat(Infinity).filter(child => child?.type === "figure").map(card => {
      const [name, state, again] = card.children.flat(Infinity).filter(Boolean);
      return { name, state, again: again?.child === "Send again" ? again.onClick : undefined };
    });
  };
  context.window = context;
  vm.runInNewContext(source, context, { filename: "index.js" });
  assert.equal(typeof notify, "function");
  s.panel = () => context.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS?.shotlink;
  s.allRows = () => {
    const page = s.panel().content;
    page.redraw();
    return page.text;
  };
  s.row = key => s.allRows().find(row => row.key === key);
  s.link = async path => {
    s.pick = path;
    await s.row(path === null ? "linked0" : "folder").child.onClick();
  };
  s.rows = () => s.allRows().filter(row => row.key !== "folder" && !String(row.key).startsWith("linked"));
  s.open = async () => {
    await s.tick(0);
    s.rows();
    await s.tick(0);
    return s.rows();
  };
  s.choose = async (key, data) => {
    const dropdown = s.rows().find(row => row.key === key).child;
    assert.equal(dropdown.type, "Dropdown");
    const option = dropdown.rgOptions.find(item => item.data === data);
    assert.ok(option, "missing option " + data);
    dropdown.onChange(option);
    await s.tick(0);
    return s.rows();
  };
  return s;
}

test("no notice until all three retries fail", async () => {
  const s = setup("offline");
  s.shot();
  for (const [i, delay] of [0, 5000, 30000, 300000].entries()) {
    await s.tick(delay);
    assert.equal(s.attempts.length, i + 1);
    assert.equal(s.notices.length, 0);
  }
  await s.tick(8000);
  assert.equal(s.notices.length, 1);
  assert.equal(s.notices[0].body.text, "Click to try again");
});

test("one burst notice, double click resends each once and shows Sent", async () => {
  const s = setup("offline");
  s.shot(); s.shot(); s.shot();
  await s.tick(343000);
  assert.equal(s.notices.length, 1);
  const toast = s.notices[0];
  assert.equal(toast.title.text, "3 screenshots not sent");
  assert.equal(s.attempts.length, 12);
  s.mode = "ok";
  toast.onClick(); toast.onClick();
  assert.equal(toast.body.text, "Sending...");
  await s.tick(400000);
  assert.deepEqual(s.commits.sort(), ["1.jpg", "2.jpg", "3.jpg"]);
  assert.equal(s.attempts.length, 15);
  assert.equal(toast.body.text, "Sent");
  assert.equal(s.notices.length, 1);
});

test("failed manual retry offers a new notice immediately after grouping", async () => {
  const s = setup("offline");
  s.shot();
  await s.tick(343000);
  s.notices[0].onClick();
  await s.tick(8000);
  assert.equal(s.notices.length, 2);
  assert.equal(s.notices[1].body.text, "Click to try again");
  await s.tick(400000);
  assert.equal(s.attempts.length, 5);
});

test("lost commit reply waits for explicit click", async () => {
  const s = setup("unsure");
  s.shot();
  await s.tick(8000);
  assert.equal(s.notices.length, 1);
  assert.equal(s.notices[0].body.text, "Check your phone. Not there? Click");
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.attempts.length, 1);
});

test("blocked notice once per game, click does nothing", async () => {
  const s = setup("blocked");
  s.shot();
  await s.tick(8000);
  const toast = s.notices[0];
  assert.equal(toast.body.text, "This game does not allow it");
  toast.onClick();
  await s.tick(11000);
  s.shot();
  await s.tick(19000);
  assert.equal(s.notices.length, 1);
  s.shot("2");
  await s.tick(8000);
  assert.equal(s.notices.length, 2);
  assert.deepEqual(s.checks, [1, 1, 2]);
  assert.deepEqual(s.attempts, []);
});

test("account change during backoff stops retries silently", async () => {
  const s = setup("offline");
  s.shot();
  await s.tick(0);
  assert.equal(s.attempts.length, 1);
  s.owner = "202";
  await s.tick(400000);
  assert.equal(s.attempts.length, 1);
  assert.equal(s.notices.length, 0);
});

async function updateWindow(mode = "update") {
  const s = await openWindow(setup(mode));
  await s.tick(15000);
  s.update = () => s.windowPage().text[0];
  return s;
}

test("an update marks the title button and comes first in the window", async () => {
  const s = await updateWindow();
  assert.deepEqual(s.notices, []);
  assert.equal(s.update().key, "update");
  assert.equal(s.update().description, "2.0.0 is out");
  assert.equal(s.update().child.child, "Update now");
  function marked() {
    assert.equal(s.buttons[0].title, "Shotlink update");
    assert.match(s.buttons[0].innerHTML, /<span/);
  }
  marked();
  s.buttons.pop();
  await s.tick(2000);
  marked();
});

test("no update leaves the button and window unmarked", async () => {
  const s = await updateWindow("ok");
  assert.doesNotMatch(s.buttons[0].innerHTML, /<span/);
  assert.ok(!s.windowPage().text.some(row => row.key === "update"));
  assert.equal(s.row("update"), undefined);
});

test("a double click installs once and cannot restart Steam", async () => {
  const s = await updateWindow();
  const click = s.update().child.onClick;
  click();
  assert.equal(s.update().description, "Updating...");
  assert.equal(s.update().child, undefined);
  click();
  await s.tick(999);
  assert.equal(s.update().child.child, "Restart Steam");
  s.update().child.onClick();
  assert.equal(s.installs, 1);
  assert.deepEqual(s.restarts, []);
  await s.tick(1);
  s.update().child.onClick();
  assert.deepEqual(s.restarts, [false]);
});

test("a running game prevents the update restart", async () => {
  const s = await updateWindow();
  s.update().child.onClick();
  await s.tick(1000);
  s.running.push(1);
  s.update().child.onClick();
  assert.equal(s.update().description, "Close your game first");
  assert.deepEqual(s.restarts, []);
});

test("a failed update links to the releases page", async () => {
  const s = await updateWindow();
  s.failInstall = true;
  s.update().child.onClick();
  await s.tick(1000);
  assert.equal(s.update().description, "The update failed");
  s.update().child.onClick();
  assert.deepEqual(s.urls, ["https://github.com/Ramix31/shotlink/releases/latest"]);
});

test("sidebar settings also offer the update", async () => {
  const s = await updateWindow();
  assert.equal(s.row("update").description, "2.0.0 is out");
  s.row("update").child.onClick();
  await s.tick(0);
  assert.equal(s.installs, 1);
  assert.equal(s.update().child.child, "Restart Steam");
});

test("without a title button one toast offers the update", async () => {
  const s = setup("update");
  await s.tick(15000);
  assert.equal(s.notices.length, 1);
  s.notices[0].onClick();
  await s.tick(0);
  assert.equal(s.installs, 1);
  assert.equal(s.notices.length, 1);
});

test("success stays silent", async () => {
  const s = setup("ok");
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.notices.length, 0);
});

test("notices missed during a game come back as one when it closes", async () => {
  const s = setup("offline");
  s.running.push({});
  s.shot();
  await s.tick(400000);
  s.shot(); s.shot();
  await s.tick(400000);
  assert.deepEqual(s.notices.map(n => n.title.text), ["Screenshot not sent", "2 screenshots not sent"]);
  s.running.pop();
  await s.tick(60000);
  assert.equal(s.notices.length, 3);
  assert.equal(s.notices[2].title.text, "3 screenshots not sent");
  s.mode = "ok";
  for (const old of s.notices) { old.onClick(); old.onClick(); }
  await s.tick(400000);
  assert.deepEqual(s.commits.sort(), ["1.jpg", "2.jpg", "3.jpg"]);
  assert.equal(s.notices.length, 3);
});

test("a clicked notice does not come back, nor does one of another account", async () => {
  for (const clicked of [true, false]) {
    const s = setup("offline");
    s.running.push({});
    s.shot();
    await s.tick(345000); // the toast is still on screen
    assert.equal(s.notices.length, 1);
    s.mode = "ok";
    if (clicked) s.notices[0].onClick();
    else s.owner = "202";
    s.running.pop();
    await s.tick(60000);
    assert.equal(s.notices.length, 1);
    assert.deepEqual(s.commits, clicked ? ["1.jpg"] : []);
  }
});

test("game closed while the notice is on screen: repeated only after it is gone", async () => {
  const s = setup("offline");
  s.running.push({});
  s.shot();
  await s.tick(344000);
  s.running.pop();
  await s.tick(9000);
  assert.equal(s.notices.length, 1);
  await s.tick(60000);
  assert.equal(s.notices.length, 2);
});

async function offline(count = 1) {
  const s = setup("offline");
  for (let i = 0; i < count; i++) s.shot();
  await s.tick(0);
  assert.equal(s.attempts.length, count);
  return s;
}

test("restart sends the offline file once even if its old handle was reused", async () => {
  const { disk, library } = await offline();
  library.unshift({ ...library[0], name: "other.jpg", handle: 1 });
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.attempts, ["1.jpg"]);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(disk.text, "");
});

test("waiting entry is on disk before upload and removed after success", async () => {
  const s = setup("ok");
  s.shot();
  await s.tick(0);
  assert.deepEqual(s.beforeUpload, ["w|101|1|10|1.jpg"]);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.disk.text, "");
});

test("restart during commit asks once and only a click resends", async () => {
  const first = setup("pending");
  first.shot();
  await first.tick(0);
  assert.deepEqual(first.commits, ["1.jpg"]);
  const { disk, library } = first;
  assert.equal(disk.text, "u|101|1|10|1.jpg");
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.attempts, []);
  assert.equal(s.notices.length, 1);
  assert.equal(s.notices[0].body.text, "Check your phone. Not there? Click");
  s.notices[0].onClick();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(disk.text, "");
  const next = setup("ok", disk, library);
  await next.tick(400000);
  assert.deepEqual(next.attempts, []);
  assert.equal(next.notices.length, 0);
});

test("explicit commit refusal restores waiting state", async () => {
  const s = setup("refused");
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.disk.text, "w|101|1|10|1.jpg");
});

test("another account leaves the entry for its owner", async () => {
  const { disk, library } = await offline();
  const other = setup("ok", disk, library);
  other.owner = "202";
  await other.tick(400000);
  assert.deepEqual(other.attempts, []);
  assert.equal(disk.text, "w|101|1|10|1.jpg");
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(disk.text, "");
});

test("screenshots older than a week are skipped", async () => {
  const { disk, library } = await offline();
  disk.now = 10000 + 8 * 86400000;
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.attempts, []);
});

test("a deleted screenshot does not prevent later uploads", async () => {
  const { disk, library } = await offline(2);
  library.shift();
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.attempts, ["2.jpg"]);
  assert.deepEqual(s.commits, ["2.jpg"]);
});

test("blocked game is removed from disk on restart", async () => {
  const { disk, library } = await offline();
  const s = setup("blocked", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.attempts, []);
  assert.equal(disk.text, "");
});

test("new photo waits for load retry without wiping the old entry", async () => {
  const { disk, library } = await offline();
  disk.loadFailures = 1;
  const s = setup("ok", disk, library);
  s.shot();
  await s.tick(0);
  assert.equal(disk.text, "w|101|1|10|1.jpg");
  await s.tick(3000);
  assert.deepEqual(s.commits, ["2.jpg"]);
  assert.equal(disk.text, "w|101|1|10|1.jpg");
  await s.tick(400000);
  assert.deepEqual(s.commits, ["2.jpg", "1.jpg"]);
  assert.equal(disk.text, "");
});

test("permanent load failure still allows new uploads and preserves disk", async () => {
  const { disk, library } = await offline();
  disk.loadFailures = Infinity;
  const s = setup("ok", disk, library);
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["2.jpg"]);
  assert.equal(disk.text, "w|101|1|10|1.jpg");
});

test("failed save still allows upload", async () => {
  const s = setup("ok", { text: "", saveFails: true });
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
});

test("corrupt entries are ignored alongside valid ones", async () => {
  const { disk, library } = await offline();
  disk.text = "garbage;x|101|1|10|1.jpg;" + disk.text + ";w|101";
  const s = setup("ok", disk, library);
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.notices.length, 0);
  assert.equal(disk.text, "");
});

test("two screenshots in the same second both survive restart", async () => {
  const { disk, library } = await offline(2);
  assert.equal(library[0].nCreated, library[1].nCreated);
  const s = setup("ok", disk, library.reverse());
  await s.tick(400000);
  assert.deepEqual(s.commits.sort(), ["1.jpg", "2.jpg"]);
  assert.equal(disk.text, "");
});

test("locked list is read again, never treated as empty", async () => {
  const { disk, library } = await offline();
  disk.locked = 2;
  const s = setup("offline", disk, library);
  s.shot();
  await s.tick(5000);
  assert.equal(disk.text.split(";").length, 2);
  s.mode = "ok";
  await s.tick(60000);
  assert.equal(s.commits.length, 2);
  assert.equal(disk.text, "");
});

test("another account's uncertain entry is neither shown nor removed", async () => {
  const disk = { text: "u|202|1|10|1.jpg" };
  const s = setup("ok", disk, [{ strGameID: "1", nCreated: 10, name: "1.jpg" }]);
  await s.tick(60000);
  assert.equal(s.notices.length, 0);
  assert.equal(disk.text, "u|202|1|10|1.jpg");
  s.shot();
  await s.tick(1000);
  assert.equal(disk.text, "u|202|1|10|1.jpg");
});

test("hour pause ignores new photos until the exact deadline", async () => {
  const s = setup("ok");
  await s.open();
  const [pause] = await s.choose("pause", "hour");
  assert.match(pause.description, /^Paused, resumes by itself at /);
  s.shot();
  await s.tick(3599999);
  s.shot();
  await s.tick(1);
  assert.deepEqual(s.attempts, []);
  assert.equal(s.disk.text, "");
  assert.equal(s.notices.length, 0);
  assert.equal(s.rows()[0].child.selectedOption, "on");
  s.shot();
  await s.tick(0);
  assert.deepEqual(s.commits, ["3.jpg"]);
});

test("restart pause lasts days, clears at startup and can be turned off manually", async () => {
  const s = setup("ok");
  await s.open();
  await s.choose("pause", "restart");
  await s.tick(3 * 86400000);
  s.shot();
  await s.tick(0);
  assert.deepEqual(s.attempts, []);
  assert.equal(s.disk.text, "");
  const next = setup("ok", s.disk, s.library);
  next.shot();
  await next.open();
  assert.deepEqual(next.commits, ["2.jpg"]);
  await next.choose("pause", "restart");
  next.shot();
  await next.choose("pause", "on");
  next.shot();
  await next.tick(0);
  assert.deepEqual(next.commits, ["2.jpg", "4.jpg"]);
});

test("pause lets an existing retry finish", async () => {
  const s = await offline();
  await s.open();
  await s.choose("pause", "restart");
  s.mode = "ok";
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.disk.text, "");
});

test("exclusion is silent, affects only that game and removal sends only new photos", async () => {
  const s = setup("ok");
  await s.open();
  await s.choose("games", "1");
  s.shot();
  s.shot("2");
  await s.tick(400000);
  assert.deepEqual(s.attempts, ["2.jpg"]);
  assert.equal(s.disk.text, "");
  assert.equal(s.notices.length, 0);
  const button = s.rows()[2].child;
  assert.equal(button.type, "DialogButton");
  assert.equal(button.child, "Remove");
  await button.onClick();
  assert.equal(s.rows().length, 2);
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["2.jpg", "3.jpg"]);
});

for (const restart of [false, true]) {
  test("exclusion drops waiting photos " + (restart ? "restored from disk" : "in backoff"), async () => {
    const old = await offline(2);
    const s = restart ? setup("ok", old.disk, old.library) : old;
    await s.open();
    assert.ok(s.disk.text);
    const attempts = s.attempts.length;
    await s.choose("games", "1");
    s.mode = "ok";
    await s.tick(400000);
    assert.equal(s.attempts.length, attempts);
    assert.deepEqual(s.commits, []);
    assert.equal(s.disk.text, "");
    assert.equal(s.notices.length, 0);
  });
}

test("non-Steam exclusion survives restart and distinguishes adjacent 64-bit IDs", async () => {
  const id = "12345678901234567890";
  const s = setup("ok");
  s.apps.push({ gameid: id, display_name: "Shortcut", rt_last_time_played: 20 });
  await s.open();
  await s.choose("games", id);
  assert.equal(s.disk.excluded, id);
  const next = setup("ok", s.disk);
  next.shot(id);
  next.shot("12345678901234567891");
  await next.tick(400000);
  assert.deepEqual(next.attempts, ["2.jpg"]);
  assert.equal(next.disk.text, "");
  assert.equal(next.notices.length, 0);
});

for (const failure of ["fail", "hang"]) {
  test("config read " + failure + " holds upload until retry succeeds", async () => {
    const s = setup("ok", { text: "", get: failure });
    s.shot();
    await s.tick(failure === "hang" ? 9999 : 4999);
    assert.equal(s.reads, 1);
    assert.deepEqual(s.attempts, []);
    assert.ok(s.disk.text);
    s.disk.get = undefined;
    await s.tick(1);
    assert.equal(s.reads, 2);
    assert.deepEqual(s.commits, ["1.jpg"]);
    assert.equal(s.notices.length, 0);
  });

  test("config write " + failure + " shows error and preserves exclusions", async () => {
    const s = setup("ok", { text: "", excluded: "2", set: failure });
    await s.open();
    await s.choose("games", "1");
    await s.tick(5000);
    const [, games, ...excluded] = s.rows();
    assert.equal(games.description, "Not saved, please try again");
    assert.deepEqual(excluded.map(row => row.key), ["2"]);
    assert.equal(s.disk.excluded, "2");
    s.shot();
    s.shot("2");
    await s.tick(400000);
    assert.deepEqual(s.commits, ["1.jpg"]);
  });
}

test("unreadable exclusions exhaust retries and show a notice without uploading", async () => {
  const s = setup("ok", { text: "", get: "hang" });
  s.shot();
  await s.tick(400000);
  assert.equal(s.reads, 4);
  assert.deepEqual(s.attempts, []);
  assert.equal(s.notices.length, 1);
  assert.equal(s.notices[0].body.text, "Click to try again");
});

test("older Millennium sends normally without a settings page", async () => {
  const s = setup("ok", { text: "", legacy: true });
  s.shot();
  await s.tick(61000);
  assert.equal(s.panel(), undefined);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.notices.length, 0);
});

test("malformed saved entries are ignored while valid exclusions still apply", async () => {
  const s = setup("ok", { text: "", excluded: "x1,,2,-1,1.0,NaN" });
  const [, , ...excluded] = await s.open();
  assert.deepEqual(excluded.map(row => row.label), ["#2"]);
  s.shot();
  s.shot("2");
  await s.tick(400000);
  assert.deepEqual(s.attempts, ["1.jpg"]);
});

test("running game first, then latest played, skipping excluded and unplayed games", async () => {
  const s = setup("ok", { text: "", excluded: "5,99" });
  for (const id of [2, 3, 4, 5]) {
    s.apps.push({ gameid: id, display_name: "Game " + id, rt_last_time_played: id === 4 ? 0 : id * 10 });
  }
  s.running.push(s.apps[0]);
  const [pause, games, known, unknown] = await s.open();
  assert.equal(pause.label, "Sending screenshots");
  assert.equal(games.label, "Never send from these games");
  assert.deepEqual(Array.from(games.child.rgOptions, item => item.label), ["One", "Game 3", "Game 2"]);
  assert.equal(known.label, "Game 5");
  assert.equal(unknown.label, "#99");
  const rows = await s.choose("games", "1");
  assert.deepEqual(Array.from(rows[1].child.rgOptions, item => item.data), ["3", "2"]);
});

test("Arabic settings labels, pause note, removal and save error", async () => {
  const s = setup("ok", { text: "", language: "ar" });
  const [pause, games] = await s.open();
  assert.equal(pause.label, "إرسال الصور");
  assert.equal(games.label, "ألعاب ما تنرسل صورها");
  assert.equal(games.child.strDefaultLabel, "أضف لعبة");
  assert.equal((await s.choose("pause", "restart"))[0].description, "موقف، يرجع لحاله إذا أعدت تشغيل Steam");
  const button = (await s.choose("games", "1"))[2].child;
  assert.equal(button.child, "شيل");
  s.disk.set = "fail";
  await button.onClick();
  assert.equal(s.rows()[1].description, "ما انحفظ، جرب مرة ثانية");
});

test("removing an exclusion before backoff ends never revives a cancelled photo", async () => {
  const s = await offline();
  await s.open();
  const rows = await s.choose("games", "1");
  await rows[2].child.onClick();
  assert.equal(s.rows().length, 2);
  s.mode = "ok";
  s.shot();
  await s.tick(400000);
  assert.deepEqual(s.commits, ["2.jpg"]);
  assert.equal(s.disk.text, "");
  assert.equal(s.notices.length, 0);
});

test("game excluded while its photo is uploading: never committed", async () => {
  const s = setup("ok");
  await s.open();
  s.duringUpload = async () => {
    s.duringUpload = null;
    s.rows().find(row => row.key === "games").child.onChange({ data: "1" });
    await new Promise(resolve => setImmediate(resolve));
  };
  s.shot();
  await s.tick(400000);
  assert.equal(s.disk.excluded, "1");
  assert.equal(s.attempts.length, 1);
  assert.deepEqual(s.commits, []);
  assert.equal(s.disk.text, "");
  assert.equal(s.notices.length, 0);
});

test("two quick changes on the page are both kept", async () => {
  const s = setup("ok");
  await s.open();
  const { onChange } = s.rows().find(row => row.key === "games").child;
  onChange({ data: "1" }); onChange({ data: "2" });
  await s.tick(0);
  assert.equal(s.disk.excluded, "1,2");
  const rows = s.rows();
  rows[2].child.onClick(); rows[3].child.onClick();
  await s.tick(0);
  assert.equal(s.disk.excluded, "");
});

test("excluding a game removes its waiting photo from disk at once", async () => {
  const s = await offline();
  await s.open();
  assert.notEqual(s.disk.text, "");
  await s.choose("games", "1");
  assert.equal(s.disk.text, "");
});

async function linked(mode) {
  const s = setup(mode);
  await s.open();
  s.picture("old.jpg");
  await s.tick(100);
  await s.link(folder);
  await s.tick(100);
  return s;
}

test("linking a folder sends only new pictures, once, without a Steam game", async () => {
  const s = await linked();
  assert.equal(s.dialog.bChooseDirectory, true);
  assert.equal(s.disk.folder, "101|" + encodeURIComponent(folder));
  assert.equal(s.row("linked0").label, folder);
  s.picture("صورة.png");
  s.picture();
  await s.tick(20000);
  assert.deepEqual(s.commits, ["صورة.png", "game.jpg"]);
  assert.deepEqual(s.gameIds, [null, null]);
});

test("closing the picker keeps the folder, a whole drive shows a warning", async () => {
  const s = await linked(), saved = s.disk.folder, note = s.row("folder").description;
  for (const pick of [Error("closed"), ""]) {
    await s.link(pick);
    assert.equal(s.disk.folder, saved);
    assert.equal(s.row("folder").description, note);
  }
  await s.link("C:\\");
  assert.equal(s.row("folder").description, "Choose the screenshot folder itself, not a whole drive");
  assert.equal(s.disk.folder, saved);
});

test("paused pictures stay skipped across restart, including a late scan after resuming", async () => {
  const s = await linked();
  await s.choose("pause", "restart");
  s.picture("paused.jpg");
  await s.tick(5000);
  s.picture("late.jpg");
  await s.tick(100);
  await s.choose("pause", "on");
  await s.tick(100);
  s.picture();
  await s.tick(10000);
  assert.deepEqual(s.commits, ["game.jpg"]);
  const next = s.restart();
  await next.tick(20000);
  assert.deepEqual(next.attempts, []);
});

test("restarting before the next scan still skips pictures taken while paused", async () => {
  const s = await linked();
  await s.choose("pause", "restart");
  s.picture();
  await s.tick(1000);
  assert.deepEqual(s.attempts, []);
  const next = s.restart(undefined, 10000);
  await next.tick(20000);
  assert.deepEqual(next.attempts, []);
});

async function waitingPicture() {
  const s = await linked("offline");
  s.picture();
  await s.tick(5000);
  assert.deepEqual(s.attempts, ["game.jpg"]);
  assert.ok(s.disk.text);
  return s;
}

test("another account neither scans the folder nor reads queued pictures", async () => {
  const next = (await waitingPicture()).restart();
  next.owner = "202";
  await next.tick(20000);
  assert.deepEqual(next.folderCalls, []);
  assert.deepEqual(next.attempts, []);
  assert.equal(next.row("linked0"), undefined);
});

for (const deleted of [false, true]) {
  test(deleted ? "deleted picture silently leaves the queue" : "offline picture sent once after restart", async () => {
    const s = await waitingPicture();
    if (deleted) s.disk.pictures.clear();
    const next = s.restart();
    await next.tick(400000);
    assert.deepEqual(next.commits, deleted ? [] : ["game.jpg"]);
    assert.deepEqual(next.notices, []);
    assert.equal(next.disk.text, "");
  });
}

for (const uploading of [false, true]) {
  test("unlink cancels a picture during " + (uploading ? "upload" : "backoff"), async () => {
    const s = uploading ? await linked() : await waitingPicture();
    if (uploading) {
      s.duringUpload = () => s.link(null);
      s.picture();
    } else {
      await s.link(null);
      s.mode = undefined;
    }
    await s.tick(400000);
    assert.deepEqual(s.attempts, ["game.jpg"]);
    assert.deepEqual(s.commits, []);
    assert.equal(s.disk.text, "");
    assert.equal(s.row("linked0"), undefined);
  });
}

test("pictures made while Steam was closed are never sent, those made after it opened are", async () => {
  const s = await linked();
  await s.tick(20000);
  s.picture("closed.jpg");
  const next = s.restart(undefined, 20000); // within the minute that is looked back
  await next.tick(100);
  next.picture("open.jpg");
  await next.tick(100000);
  assert.deepEqual(next.commits, ["open.jpg"]);
});

test("a picture made while the settings are still loading is sent", async () => {
  const s = await linked();
  s.disk.slowFolder = 4000;
  const next = s.restart(undefined, 20000);
  await next.tick(1000);
  next.picture();
  await next.tick(20000);
  assert.deepEqual(next.commits, ["game.jpg"]);
});

test("a picture taken right before pausing is sent, those of every pause are not", async () => {
  const s = await linked();
  await s.tick(20000);
  s.picture("before.jpg");
  await s.tick(10);
  await s.choose("pause", "hour");
  await s.tick(10);
  s.picture("first.jpg");
  await s.tick(10);
  await s.choose("pause", "on");
  await s.tick(10);
  s.picture("between.jpg");
  await s.tick(10);
  await s.choose("pause", "restart");
  await s.tick(10);
  s.picture("second.jpg");
  await s.tick(20000);
  await s.choose("pause", "on");
  await s.tick(20000);
  assert.deepEqual(s.commits, ["before.jpg", "between.jpg"]);
});

test("a picture made before linking or while paused stays unsent when it is edited afterwards", async () => {
  const s = await linked();
  s.picture("old.jpg", folder, s.now() - 5000);
  await s.tick(20000);
  await s.choose("pause", "restart");
  const made = s.now() + 10;
  await s.tick(5000);
  await s.choose("pause", "on");
  await s.tick(1000);
  s.picture("paused.jpg", folder, made);
  await s.tick(20000);
  assert.deepEqual(s.commits, []);
});

test("another picture in place of a waiting one: only sent if it was taken while sending is on", async () => {
  for (const [paused, closed] of [[false, false], [true, false], [false, true]]) {
    let s = await waitingPicture();
    if (paused) await s.choose("pause", "restart");
    await s.tick(10000); // the next attempt is 30 s later, so the folder is looked through before it
    s.picture();
    if (closed) s = s.restart(undefined, 20000); else { await s.tick(10000); s.mode = undefined; }
    await s.tick(400000);
    assert.deepEqual(s.commits, paused || closed ? [] : ["game.jpg"]);
    assert.equal(s.disk.text, "");
  }
});

test("nothing is committed while the disk still lists the picture as waiting", async () => {
  const s = setup();
  s.onSave = () => { s.disk.saveFails = true; };
  s.shot();
  await s.tick(1000);
  assert.equal(s.attempts.length, 1);
  assert.deepEqual(s.commits, []);
  s.onSave = null;
  s.disk.saveFails = false;
  await s.tick(10000);
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.disk.text, "");
});

test("Steam's own copies in a linked folder are skipped", async () => {
  const s = await linked();
  s.picture("20261227154003_1.jpg");
  s.picture("2379780_20261227154003_1.png");
  s.picture();
  await s.tick(20000);
  assert.deepEqual(s.commits, ["game.jpg"]);
});

test("missing folder logs once and catches up when available", async () => {
  const s = await linked();
  s.missing = true;
  s.picture();
  await s.tick(20000);
  assert.equal(s.logs.filter(line => line.startsWith("folder:") && line.includes("missing")).length, 1);
  assert.deepEqual(s.attempts, []);
  s.missing = false;
  await s.tick(10000);
  assert.deepEqual(s.commits, ["game.jpg"]);
});

test("restart right after resuming still skips pictures taken while paused", async () => {
  const s = await linked();
  await s.choose("pause", "restart");
  s.picture();
  await s.tick(100);
  await s.choose("pause", "on");
  const next = s.restart(undefined, 10000);
  await next.tick(20000);
  assert.deepEqual(next.attempts, []);
});

test("a picture moved into the folder a little later is still sent once", async () => {
  const s = await linked();
  await s.tick(30000);
  s.disk.pictures.set(folder + "\\moved.jpg", { time: s.now() - 20000, made: s.now() - 20000 });
  await s.tick(100000);
  assert.deepEqual(s.commits, ["moved.jpg"]);
});

test("removing the folder right after a restart drops the waiting picture", async () => {
  const next = (await waitingPicture()).restart();
  await next.open();
  await next.link(null);
  await next.link(folder);
  await next.tick(400000);
  assert.deepEqual(next.attempts, []);
  assert.equal(next.disk.text, "");
});

test("a folder linked on a fresh install is watched", async () => {
  const s = setup();
  await s.open();
  await s.link(folder);
  await s.tick(100);
  s.picture();
  await s.tick(20000);
  assert.deepEqual(s.commits, ["game.jpg"]);
});

const other = "D:\\Other";
async function twoFolders(mode) {
  const s = await linked(mode);
  await s.link(other);
  await s.tick(100);
  assert.deepEqual([s.row("linked0").label, s.row("linked1").label], [folder, other]);
  return s;
}

test("two folders: both are sent, also with the same file name, and both survive a restart", async () => {
  const s = await twoFolders();
  s.picture();
  s.picture("game.jpg", other);
  await s.tick(20000);
  assert.deepEqual(s.commits, ["game.jpg", "game.jpg"]);
  const next = s.restart(undefined, 1000);
  await next.tick(100);
  next.picture("a.jpg");
  next.picture("b.jpg", other);
  await next.tick(20000);
  assert.deepEqual(next.commits.sort(), ["a.jpg", "b.jpg"]);
});

test("removing one folder cancels only its own waiting picture, also after a restart", async () => {
  for (const restart of [false, true]) {
    let s = await twoFolders("offline");
    s.picture("a.jpg");
    s.picture("b.jpg", other);
    await s.tick(10000);
    await s.link(null);
    assert.equal(s.row("linked0").label, other);
    if (restart) s = s.restart(); else s.mode = undefined;
    await s.tick(400000);
    assert.deepEqual(s.commits, ["b.jpg"]);
    assert.equal(s.disk.text, "");
  }
});

test("a missing folder does not hold up the other one", async () => {
  const s = await twoFolders();
  s.missing = folder;
  s.picture("b.jpg", other);
  await s.tick(20000);
  assert.deepEqual(s.commits, ["b.jpg"]);
  assert.equal(s.logs.filter(line => line.startsWith("folder:")).length, 1);
});

test("the same folder twice changes nothing, one inside another is refused", async () => {
  const s = await linked();
  await s.link("D:\\Other\\sub");
  const saved = s.disk.folder;
  await s.link(folder.toUpperCase());
  assert.equal(s.disk.folder, saved);
  for (const path of [folder.toUpperCase() + "\\sub", "D:\\Other"]) {
    await s.link(path);
    await s.tick(0);
    assert.equal(s.row("folder").description, "It overlaps a folder in the list. Remove that one first");
    assert.equal(s.disk.folder, saved);
  }
});

test("a folder that could not be saved is not linked and says so", async () => {
  const s = await linked(), saved = s.disk.folder;
  s.failFolder = 1;
  await s.link("D:\\Other");
  await s.tick(0);
  assert.equal(s.row("folder").description, "Not saved, please try again");
  assert.equal(s.row("linked1"), undefined);
  assert.equal(s.disk.folder, saved);
});

test("account switched or folder removed at the last moment: not committed", async () => {
  for (const change of [s => { s.owner = "202"; }, s => s.link(null)]) {
    const s = await linked();
    s.onSave = text => { if (text.startsWith("u|")) { s.onSave = null; return change(s); } };
    s.picture();
    await s.tick(20000);
    assert.equal(s.attempts.length, 1);
    assert.deepEqual(s.commits, []);
    assert.ok(!s.disk.text.startsWith("u|"));
  }
});

test("a folder picture closed during its commit is only offered after a restart", async () => {
  const s = await linked("pending");
  s.picture();
  await s.tick(10000);
  assert.ok(s.disk.text.startsWith("u|"));
  const next = s.restart();
  await next.tick(30000);
  assert.deepEqual(next.attempts, []);
  assert.equal(next.notices.length, 1);
  next.notices[0].onClick();
  await next.tick(1000);
  assert.deepEqual(next.commits, ["game.jpg"]);
});

async function openWindow(s) {
  s.desktop();
  await s.tick(2000);
  s.buttons[0].click();
  await s.tick(0);
  return s;
}

test("title button survives replacement and opens only one window by click or Enter", async () => {
  const s = setup();
  s.desktop();
  await s.tick(6000);
  assert.equal(s.buttons.length, 1);
  s.buttons.pop();
  await s.tick(4000);
  assert.equal(s.buttons.length, 1);
  const b = s.buttons[0], enter = () => b.keydown({ key: "Enter", preventDefault() {} });
  b.click(); b.click(); enter();
  assert.equal(s.windows.length, 1);
  s.windows.length = 0; // closed by Steam itself, e.g. with its main window
  enter(); b.click();
  assert.equal(s.windows.length, 1);
});

test("settings and uploads work without Millennium modal helpers", async () => {
  const s = setup();
  await s.open();
  await s.choose("games", "1");
  s.shot(); s.shot("2");
  await s.tick(6000);
  assert.deepEqual(s.commits, ["2.jpg"]);
  assert.ok(s.row("1"));
});

test("latest shows eight newest pictures, live progress and only the current account", async () => {
  const s = await openWindow(setup());
  for (let i = 2; i <= 10; i++) {
    s.apps.push({ gameid: i, display_name: String(i) });
    await s.shot(String(i));
    assert.equal(s.latest()[0].state, "Sending");
    await s.tick(0);
  }
  assert.deepEqual(s.latest().map(item => item.name), ["10", "9", "8", "7", "6", "5", "4", "3"]);
  assert.ok(s.latest().every(item => item.state === "Sent" && !item.again));
  s.owner = "202";
  await s.shot();
  await s.tick(0);
  assert.deepEqual(s.latest().map(item => item.name), ["One"]);
});

test("excluded and deleted pictures leave the window", async () => {
  const s = await openWindow(setup("offline"));
  await s.choose("games", "1");
  await s.shot();
  assert.equal(s.latest().length, 1);
  await s.tick(0);
  assert.deepEqual(s.latest(), []);
  await s.link(folder);
  await s.tick(100);
  s.picture();
  await s.tick(5000);
  assert.equal(s.latest()[0].name, "game");
  s.disk.pictures.clear();
  await s.tick(5000);
  assert.deepEqual(s.latest(), []);
});

test("window retries an unreadable folder picture once per click until sent", async () => {
  const s = await openWindow(setup("unreadable"));
  await s.link(folder);
  await s.tick(100);
  const reads = () => s.folderCalls.filter(method => method === "read_picture").length;
  s.picture();
  await s.tick(400000);
  assert.equal(reads(), 4);
  assert.equal(s.latest()[0].state, "Not sent");
  s.latest()[0].again();
  await s.tick(400000);
  assert.equal(reads(), 5);
  assert.equal(s.latest()[0].state, "Not sent");
  assert.ok(s.disk.text);
  assert.deepEqual(s.attempts, []);
  s.mode = "ok";
  s.latest()[0].again();
  await s.tick(400000);
  assert.equal(reads(), 6);
  assert.deepEqual(s.attempts, ["game.jpg"]);
  assert.deepEqual(s.commits, ["game.jpg"]);
  assert.equal(s.disk.text, "");
  assert.equal(s.latest()[0].state, "Sent");
  assert.equal(s.latest()[0].again, undefined);
});

for (const outside of [false, true]) {
  test("window click after " + (outside ? "folder removal" : "game exclusion") + " sends nothing", async () => {
    const s = await openWindow(setup("offline"));
    if (outside) {
      await s.link(folder);
      await s.tick(100);
      s.picture();
    } else s.shot();
    await s.tick(400000);
    const [{ again }] = s.latest();
    assert.equal(s.attempts.length, 4);
    if (outside) await s.link(null);
    else await s.choose("games", "1");
    s.mode = "ok";
    again();
    await s.tick(10000);
    assert.equal(s.attempts.length, 4);
    assert.deepEqual(s.commits, []);
  });
}

for (const order of ["window twice", "window then notice", "notice then window"]) {
  test("one resend for " + order, async () => {
    const s = await openWindow(setup("offline"));
    await s.shot();
    assert.equal(s.latest()[0].state, "Sending");
    await s.tick(343000);
    const [{ state, again }] = s.latest(), [toast] = s.notices;
    assert.equal(state, "Not sent");
    s.mode = "ok";
    if (order === "notice then window") toast.onClick();
    again();
    if (order === "window twice") again();
    if (order === "window then notice") toast.onClick();
    await s.tick(0);
    assert.equal(s.latest()[0].state, "Sent");
    if (order === "window twice") toast.onClick();
    await s.tick(10000);
    assert.equal(s.attempts.length, 5);
    assert.deepEqual(s.commits, ["1.jpg"]);
    assert.equal(toast.body.text, "Sent");
  });
}

for (const playing of [false, true]) {
  test("window resend skips " + (playing ? "game exit reminder" : "gathering notice"), async () => {
    const s = await openWindow(setup("offline"));
    if (playing) s.running.push(s.apps[0]);
    s.shot();
    await s.tick(playing ? 353000 : 335000);
    assert.equal(s.notices.length, Number(playing));
    s.mode = "ok";
    s.latest()[0].again();
    await s.tick(0);
    s.running.length = 0;
    await s.tick(20000);
    assert.deepEqual(s.commits, ["1.jpg"]);
    assert.equal(s.notices.length, Number(playing));
  });
}

for (const [mode, message] of [["limited", "Your Steam account is limited"], ["blocked", "This game does not allow it"], ["big", "Larger than 100 MB"]]) {
  test("no window retry for " + mode, async () => {
    const s = await openWindow(setup(mode));
    s.shot();
    await s.tick(0);
    assert.equal(s.latest()[0].state, message);
    assert.equal(s.latest()[0].again, undefined);
  });
}

for (const restart of [false, true]) {
  test("uncertain upload waits for a window click" + (restart ? " after restart" : ""), async () => {
    let s = await openWindow(setup(restart ? "pending" : "unsure"));
    s.shot();
    await s.tick(0);
    assert.equal(s.commits.length, 1);
    if (restart) s = await openWindow(s.restart());
    s.mode = "ok";
    await s.tick(400000);
    assert.equal(s.attempts.length, restart ? 0 : 1);
    assert.equal(s.latest()[0].state, "May not have arrived");
    s.latest()[0].again();
    await s.tick(0);
    assert.equal(s.commits.length, restart ? 1 : 2);
    assert.equal(s.latest()[0].state, "Sent");
  });
}

test("a broken thumbnail leaves the upload intact", async () => {
  const s = await openWindow(setup());
  s.badCanvas = true;
  s.shot();
  await s.tick(0);
  assert.ok(s.logs.some(line => line.includes("canvas failed")));
  assert.deepEqual(s.commits, ["1.jpg"]);
  assert.equal(s.latest()[0].state, "Sent");
});

test("notice clicked after its game was excluded sends nothing", async () => {
  const s = setup("offline");
  await s.open();
  s.shot();
  await s.tick(343100);
  assert.equal(s.notices.length, 1);
  s.mode = undefined;
  await s.choose("games", "1");
  s.notices[0].onClick();
  await s.tick(10000);
  assert.deepEqual(s.commits, []);
});

for (const mode of ["upload fails", "refused"]) {
  test("an uncertain picture whose resend fails is not sent by itself after a restart: " + mode, async () => {
    let s = await openWindow(setup("unsure"));
    s.shot();
    await s.tick(0);
    s.mode = mode;
    if (mode === "upload fails") s.duringUpload = () => { throw Error("lost connection"); };
    s.latest()[0].again();
    await s.tick(0);
    assert.match(s.disk.text, /^u\|/);
    s = await openWindow(s.restart());
    await s.tick(400000);
    assert.deepEqual(s.commits, []);
    assert.equal(s.latest()[0].state, "May not have arrived");
  });
}

test("a picture that fails again while its notice is up is counted once", async () => {
  const s = await openWindow(setup("offline"));
  s.shot();
  await s.tick(343100);
  assert.equal(s.notices[0].title.text, "Screenshot not sent");
  s.latest()[0].again();
  await s.tick(0);
  assert.equal(s.notices[0].title.text, "Screenshot not sent");
});

test("private details are dropped from every kind of picture, the rest is untouched", async () => {
  const be = n => String.fromCharCode(n >> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255);
  const jpg = (code, data) => "\xff" + code + be(data.length + 2).slice(2) + data;
  const png = (type, data) => be(data.length) + type + data + "CRC!";
  const head = "\x89PNG\r\n\x1a\n";
  for (const [file, expected] of [
    ["\xff\xd8" + jpg("\xe0", "JFIF") + jpg("\xe1", "GPS") + jpg("\xe2", "ICC") + jpg("\xed", "IPTC") + jpg("\xfe", "me") + "\xff" + jpg("\xfe", "padded") + jpg("\xda", "") + "x\xff\0\xff\xd0y" + jpg("\xfe", "me") + jpg("\xda", "") + "z\xff\xd9", "\xff\xd8" + jpg("\xe0", "JFIF") + jpg("\xe2", "ICC") + "\xff" + jpg("\xda", "") + "x\xff\0\xff\xd0y" + jpg("\xda", "") + "z\xff\xd9"],
    [head + png("IHDR", "size") + png("tEXt", "me") + png("iCCP", "colour") + png("eXIf", "GPS") + png("IDAT", "tEXt") + png("iTXt", "XMP") + png("IEND", ""), head + png("IHDR", "size") + png("iCCP", "colour") + png("IDAT", "tEXt") + png("IEND", "")],
    [head + be(4000000000) + "tEXtcut", head + be(4000000000) + "tEXtcut"], // damaged: sent as it is
  ]) {
    const s = setup();
    s.file = Uint8Array.from(Buffer.from(file, "latin1")).buffer;
    s.shot();
    await s.tick(0);
    assert.equal(s.uploaded, expected);
  }
});

const oldName = "صورة قديمة.JPG", oldPath = "D:\\Archive\\" + oldName;
const oldRow = s => s.windowPage().text.find(row => row.key === "old");
async function pickOld(s, path = oldPath) {
  s.pick = path;
  await oldRow(s).child.onClick();
  await s.tick(0);
}

test("choose an old picture from an unlinked folder once without a game", async () => {
  const s = await openWindow(setup(undefined, { text: "", now: 864000000 }));
  s.disk.pictures.set(oldPath, { made: 1, time: 2 });
  await s.tick(864000);
  assert.equal(oldRow(s).child.child, "Choose a picture");
  await pickOld(s);
  await s.tick(10000);
  assert.deepEqual(s.commits, [oldName]);
  assert.deepEqual(s.gameIds, [null]);
  assert.deepEqual(s.latest().map(item => item.state), ["Sent"]);
});

test("closing the picture picker or choosing nothing does nothing", async () => {
  const s = await openWindow(setup());
  for (const path of [Error("cancel"), ""]) await pickOld(s, path);
  assert.deepEqual(s.latest(), []);
  assert.deepEqual(s.attempts, []);
});

test("invalid pictures show an error until a valid pick", async () => {
  const s = await openWindow(setup()), note = oldRow(s).description;
  for (const path of ["C:\\a.gif", "C:\\a.heic", "\\\\server\\share\\a.jpg", "C:\\a"]) {
    s.disk.pictures.set(path, { made: 1, time: 2 });
    await pickOld(s, path);
    assert.equal(oldRow(s).description, "Choose a PNG, JPG or WebP picture from a drive on this PC");
    assert.deepEqual(s.latest(), []);
    assert.deepEqual(s.attempts, []);
  }
  s.picture();
  await pickOld(s, folder + "\\game.jpg");
  assert.equal(oldRow(s).description, note);
  assert.deepEqual(s.commits, ["game.jpg"]);
});

test("a manual pick works while paused", async () => {
  const s = await openWindow(setup());
  await s.choose("pause", "restart");
  s.picture(oldName, "D:\\Archive");
  await pickOld(s);
  assert.deepEqual(s.commits, [oldName]);
});

test("offline picks retry and Send again works online without saving the pick", async () => {
  const s = await openWindow(setup("offline")), before = s.disk.text;
  s.picture(oldName, "D:\\Archive");
  await pickOld(s);
  await s.tick(343000);
  assert.ok(s.attempts.length > 1);
  assert.equal(s.latest()[0].state, "Not sent");
  assert.equal(s.disk.text, before);
  s.mode = "ok";
  s.latest()[0].again();
  await s.tick(0);
  assert.deepEqual(s.commits, [oldName]);
  assert.equal(s.latest()[0].state, "Sent");
  assert.ok(s.beforeUpload.every(text => text === before));
  assert.equal(s.disk.text, before);
});

test("the sidebar has no picture picker", async () => {
  const s = setup();
  await s.open();
  assert.equal(s.row("old"), undefined);
});

test("a WebP is sent as a PNG, whatever its name says", async () => {
  for (const name of ["a.webp", "a.jpg"]) {
    const s = await openWindow(setup());
    s.content = "RIFF\x1a\0\0\0WEBPVP8X secret";
    s.picture(name);
    await pickOld(s, folder + "\\" + name);
    assert.equal(s.uploaded, "pixels as image/png");
    assert.deepEqual(s.sent, ["picture.png", "image/png", s.uploaded.length]);
    assert.equal(s.latest()[0].state, "Sent");
  }
});

test("a WebP that cannot be converted is reported, never sent as it is", async () => {
  const s = await openWindow(setup());
  Object.assign(s, { content: "RIFF\x1a\0\0\0WEBPVP8X", badPng: true });
  s.picture("a.webp");
  await pickOld(s, folder + "\\a.webp");
  await s.tick(343000);
  assert.deepEqual(s.attempts, []);
  assert.equal(s.latest()[0].state, "Not sent");
});

test("no second check while an update waits for its click: it would drop the package", async () => {
  const s = setup("update");
  s.mode = "ok";
  await s.tick(15000);
  assert.equal(s.updateChecks, 1);
  for (let i = 0; i < 145; i++) await s.tick(300000);
  assert.equal(s.updateChecks, 2); // nothing found yet, so it looks again
  s.mode = "update";
  for (let i = 0; i < 145; i++) await s.tick(300000);
  assert.equal(s.updateChecks, 3);
  for (let i = 0; i < 145; i++) await s.tick(300000);
  assert.equal(s.updateChecks, 3);
});

test("the notice that replaces the button follows the update", async () => {
  const s = setup("update");
  await s.tick(15000);
  const text = () => s.notices[0].body.text;
  assert.equal(text(), "2.0.0 is out. Update now");
  s.notices[0].onClick();
  assert.equal(text(), "Updating...");
  await s.tick(1000);
  s.running.push(1);
  s.notices[0].onClick();
  assert.equal(text(), "Close your game first. Restart Steam");
  assert.deepEqual(s.restarts, []);
});
