(() => {
  const NAME = "shotlink";
  window.MILLENNIUM_BACKEND_IPC?.postMessage(1, { pluginName: NAME });
  if (location.hostname !== "steamloopback.host" || window.__shotlink) return;
  window.__shotlink = true;

  const log = text => {
    console.log(`[${NAME}] ${text}`);
    try {
      Promise.resolve(window.Millennium?.callServerMethod(NAME, "log_line", { text })).catch(() => {});
    } catch {}
  };

  // Same three requests as Steam's own "Send to phone" button.
  const base = window.WebConfig?.COMMUNITY_BASE_URL || window.Config?.COMMUNITY_BASE_URL || "https://steamcommunity.com/";
  const lang = window.Config?.LANGUAGE || "english";

  function sessionId() {
    const found = document.cookie.match(/(?:^|;\s*)sessionid=([^;]+)/);
    if (found) return decodeURIComponent(found[1]);
    const id = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    document.cookie = `sessionid=${id}; path=/`;
    return id;
  }

  // Drops JPEG APP1 (EXIF) blocks, as Steam does before uploading.
  function stripExif(bytes) {
    const view = new DataView(bytes), parts = [];
    let start = 0;
    if (bytes.byteLength > 4 && view.getUint16(0) === 0xffd8) {
      for (let pos = 2; pos + 4 <= bytes.byteLength;) {
        const marker = view.getUint16(pos), end = pos + 2 + view.getUint16(pos + 2);
        if (marker === 0xffda || marker >> 8 !== 0xff || end > bytes.byteLength) break;
        if (marker === 0xffe1) { parts.push(bytes.slice(start, pos)); start = end; }
        pos = end;
      }
    }
    parts.push(bytes.slice(start));
    return parts;
  }

  const within = (promise, ms, what) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}: no answer`)), ms);
    Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
  });

  async function post(step, path, fields, ms = 20000) {
    const body = new FormData();
    for (const [k, v] of Object.entries({ sessionid: sessionId(), l: lang, ...fields })) body.append(k, String(v));
    const res = await fetch(base + "tempcloud/" + path, {
      method: "POST", credentials: "include", body, signal: AbortSignal.timeout(ms),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${step}: HTTP ${res.status} ${json?.message ?? ""}`);
    return json;
  }

  const MIME = { png: "image/png", avif: "image/avif", webp: "image/webp" };
  const MAX_BYTES = 100 * 1024 * 1024;
  const final = message => Object.assign(new Error(message), { final: true }); // not worth retrying

  // Steam disables its own button for limited accounts and for games that forbid uploads.
  async function checkAllowed(strGameID) {
    if (window.App?.GetCurrentUser?.()?.bIsLimited) throw final("limited Steam account");
    const appId = Number(strGameID);
    if (!(appId > 0 && appId < 2 ** 32)) return; // non-Steam shortcut
    const details = await new Promise(resolve => {
      let sub;
      const done = d => { clearTimeout(timer); resolve(d); setTimeout(() => { try { sub?.unregister?.(); } catch {} }); };
      const timer = setTimeout(done, 5000);
      sub = SteamClient.Apps.RegisterForAppDetails(appId, done);
    });
    if (details?.bDisableUserMediaUpload) throw final("this game does not allow uploads");
  }

  const CHUNK = 3 * 1024 * 1024; // same as in main.lua

  async function readPng(path) {
    const parts = [];
    let size = 0, part;
    do {
      const reply = await within(window.Millennium.callServerMethod(NAME, "read_png", {
        payload: JSON.stringify({ path, offset: size }),
      }), 15000, "read PNG");
      const text = String(reply).replace(/^"|"$/g, ""); // Millennium returns strings with their quotes
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error(`unexpected reply: ${text.slice(0, 120)}`);
      part = Uint8Array.from(atob(text), c => c.charCodeAt(0));
      parts.push(part);
      size += part.length;
    } while (part.length === CHUNK && size <= MAX_BYTES);
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }

  // Steam's normal screenshot is a JPEG at quality 90. With "Save an uncompressed copy" on, it also
  // writes a lossless PNG, which phones open too. AVIF copies are skipped: many phones cannot.
  async function losslessCopy(strGameID, jpegName) {
    const { save_uncompressed_screenshots: on, enable_avif_screenshots: avif, screenshots_path: dir } =
      window.settingsStore?.clientSettings ?? {};
    if (!on || avif || !dir) return;
    const name = `${strGameID}_${jpegName.replace(/\.\w+$/, "")}.png`;
    for (let i = 0; i < 10; i++) { // the PNG is written a moment after the JPEG
      const bytes = await readPng(`${dir.replace(/[\\/]+$/, "")}\\${name}`);
      const complete = String.fromCharCode(...bytes.slice(-8, -4)) === "IEND";
      if (bytes.length > MAX_BYTES) break;
      if (complete) return { name, bytes: bytes.buffer };
      await new Promise(r => setTimeout(r, 1000));
    }
    log(`no usable PNG copy (${name}), sending the JPEG`);
  }

  async function readJpeg(shot) {
    const local = await fetch(new URL(shot.strUrl, "https://steamloopback.host/"), { signal: AbortSignal.timeout(15000) });
    if (!local.ok) throw new Error(`read screenshot: HTTP ${local.status}`);
    return local.arrayBuffer();
  }

  const account = () => window.App?.GetCurrentUser?.()?.strSteamID;

  async function send({ strGameID, hHandle }, owner) {
    if (account() !== owner) throw final("the Steam account changed");
    await checkAllowed(strGameID);
    const { Screenshots, Auth } = SteamClient;
    const [shot, path, machine] = await within(Promise.all([
      Screenshots.GetLocalScreenshotByHandle(strGameID, hHandle),
      Screenshots.GetLocalScreenshotPath(strGameID, hHandle),
      within(Auth.GetLocalHostname(), 5000, "hostname").catch(() => ""),
    ]), 10000, "screenshot info");
    let name = path.split(/[\\/]/).pop(), bytes;
    const lossless = await losslessCopy(strGameID, name).catch(e => { log(`PNG copy: ${e?.message ?? e}`); });
    if (lossless) ({ name, bytes } = lossless);
    else bytes = await readJpeg(shot);
    const type = MIME[name.split(".").pop().toLowerCase()] ?? "image/jpeg";
    if (bytes.byteLength > MAX_BYTES) throw final("larger than 100 MB");
    const file = new Blob(stripExif(bytes), { type });

    let { nWidth: width, nHeight: height } = shot;
    if (!(width > 0 && height > 0)) ({ width, height } = await createImageBitmap(file));

    const common = {
      file_name: `${performance.now()}_${name}`,
      file_sha: Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join(""),
      file_image_width: width,
      file_image_height: height,
      file_type: type,
    };
    const begin = await post("begin", `beginfileupload/?l=${lang}`, { ...common, file_size: file.size });
    const r = begin?.result;
    if (!r) throw new Error(`begin: ${begin?.message ?? "refused"}`);

    const commit = (success, ms) => post("commit", "commitfileupload/", {
      ...common, success, ugcid: r.ugcid, timestamp: begin.timestamp, hmac: begin.hmac,
      bucket: 3, media_type: 2, content_game_id: strGameID, machine_name: machine,
    }, ms);
    const headers = {};
    for (const h of r.request_headers) if (!/^(host|content-length)$/i.test(h.name)) headers[h.name] = h.value;
    try {
      if (!r.use_https) throw final("Steam offered an unencrypted upload");
      const put = await fetch(`https://${r.url_host}${r.url_path}`, { method: "PUT", headers, body: file, signal: AbortSignal.timeout(180000) });
      if (!put.ok) throw new Error(`upload: HTTP ${put.status}`);
    } catch (e) {
      await commit(0, 10000).catch(() => {});
      throw e;
    }
    // Steam may have accepted this even if the reply is lost, so a retry could send it twice.
    const reply = await commit(1).catch(e => { throw final(e.message); });
    if (!reply || (reply.success ?? 1) != 1) throw final(`Steam did not confirm: ${reply?.message ?? "unreadable reply"}`);
    return name;
  }

  // Two uploads at a time; a screenshot waiting to be retried does not hold up the others.
  const RETRY_AFTER = [5000, 30000, 300000];
  const waiting = [];
  let running = 0;

  async function pump() {
    if (running >= 2 || !waiting.length) return;
    running++;
    const job = waiting.shift();
    try { log(`sent ${await send(job.details, job.owner)}`); }
    catch (e) {
      const wait = e?.final ? undefined : RETRY_AFTER[job.tries++];
      log(`failed: ${e?.message ?? e}${wait ? `, retrying in ${wait / 1000}s` : ", gave up"}`);
      if (wait) setTimeout(() => enqueue(job), wait);
    } finally {
      running--;
      pump();
    }
  }

  function enqueue(job) {
    waiting.push(job);
    pump();
  }

  // Update notice, in Millennium's own toast style. Millennium only announces plugins from its store.
  // The download, its signature check and the installation are in main.lua.
  const DOWNLOAD = "https://github.com/Ramix31/shotlink/releases/latest";
  const TEXTS = {
    ar: {
      title: "تحديث Shotlink", offer: v => `نزل ${v}، اضغط للتحديث`, busy: () => "جاري التحديث...",
      done: () => "تم. اضغط لإعادة تشغيل Steam", game: () => "اقفل اللعبة أول ثم اضغط هنا", failed: () => "ما كمل. اضغط لتحميله بنفسك",
    },
    en: {
      title: "Shotlink update", offer: v => `Click to update to ${v}`, busy: () => "Updating...",
      done: () => "Done. Click to restart Steam", game: () => "Close your game, then click", failed: () => "Failed. Click to download it",
    },
  };
  let announced = "";

  const callUpdater = async method =>
    String(await within(window.Millennium.callServerMethod(NAME, method, {}), 40000, method)).replace(/^"|"$/g, "");

  // One notice whose text follows the update: a toast stays on screen after a click, and the next one waits behind it.
  function announce(version, language) {
    const { toaster, IconsModule } = window.MILLENNIUM_API, React = window.SP_REACT;
    const texts = TEXTS[language], dir = language === "ar" ? "rtl" : "ltr", watchers = new Set();
    let state = "offer", since = 0;
    const set = next => { state = next; since = Date.now(); watchers.forEach(redraw => redraw({})); };

    function Body() {
      const redraw = React.useState()[1];
      React.useEffect(() => { watchers.add(redraw); return () => watchers.delete(redraw); }, []);
      return React.createElement("span", { dir }, texts[state](version));
    }

    const show = () => toaster.toast({
      title: React.createElement("span", { dir }, texts.title), body: React.createElement(Body), duration: 10000, onClick,
      logo: IconsModule?.Download && React.createElement(IconsModule.Download),
    });

    async function onClick() {
      if (Date.now() - since < 1000) return; // a double click must not also restart Steam
      if (state === "offer") {
        set("busy");
        const result = await callUpdater("install_update").catch(e => { log(`update: ${e?.message ?? e}`); });
        set(result === "ok" ? "done" : "failed");
        show(); // in case the first one is about to disappear
      } else if (state === "done" || state === "game") {
        if (window.SteamUIStore?.RunningApps?.length) set("game");
        else SteamClient.User.StartRestart(false);
      } else if (state === "failed") SteamClient.System.OpenInSystemBrowser(DOWNLOAD);
    }
    show();
  }

  async function checkUpdate() {
    try {
      const version = await callUpdater("check_update");
      if (!/^\d+\.\d+\.\d+$/.test(version) || version === announced) return;
      announce(version, await callUpdater("notice_language").catch(() => "") === "ar" ? "ar" : "en");
      announced = version;
    } catch (e) { log(`update check: ${e?.message ?? e}`); }
  }

  function register() {
    const sessions = window.SteamClient?.GameSessions;
    if (!sessions?.RegisterForScreenshotNotification) return false;
    sessions.RegisterForScreenshotNotification(e => {
      if (e.strOperation === "written" && e.details) enqueue({ details: e.details, owner: account(), tries: 0 });
    });
    log("ready");
    setTimeout(checkUpdate, 15000); // after Steam has settled
    setInterval(checkUpdate, 12 * 3600 * 1000);
    return true;
  }

  // Steam may create SteamClient's members a moment after this script loads.
  let checks = 0;
  const timer = setInterval(start, 250);
  function start() {
    try { if (register()) return clearInterval(timer); }
    catch (e) { clearInterval(timer); return log(`failed to start: ${e?.message ?? e}`); }
    if (++checks === 240) log("failed to start: Steam's screenshot event not found");
  }
  start();
})();
