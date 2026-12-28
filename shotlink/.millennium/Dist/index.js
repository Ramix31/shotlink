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

  // Drops what a picture says about its owner (EXIF with GPS, XMP, IPTC, comments). The pixels and colours stay as they are.
  function stripMetadata(bytes) {
    const view = new DataView(bytes), parts = [], size = bytes.byteLength;
    const name = at => String.fromCharCode(...new Uint8Array(bytes, at, 4));
    let start = 0;
    const next = (pos, end, drop) => {
      if (drop) { parts.push(bytes.slice(start, pos)); start = end; }
      return end;
    };
    if (size > 4 && view.getUint16(0) === 0xffd8) {
      for (let pos = 2; pos + 4 <= size;) {
        const marker = view.getUint16(pos), end = pos + 2 + view.getUint16(pos + 2);
        if (marker === 0xffff) { pos++; continue; } // padding
        if (marker === 0xffd9 || marker >> 8 !== 0xff || end > size) break;
        pos = next(pos, end, [0xffe1, 0xffed, 0xfffe].includes(marker));
        if (marker !== 0xffda) continue;
        // the pixels follow without a length; the next marker is an FF that is not 00 (data) or D0-D7 (restart)
        while (pos + 1 < size && (view.getUint8(pos) !== 0xff || view.getUint8(pos + 1) === 0 || (view.getUint8(pos + 1) & 0xf8) === 0xd0)) pos++;
      }
    } else if (size > 12 && name(0) === "\x89PNG") {
      for (let pos = 8; pos + 12 <= size;) {
        const end = pos + 12 + view.getUint32(pos);
        if (end > size) break;
        pos = next(pos, end, ["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(name(pos + 4)));
      }
    }
    parts.push(bytes.slice(start));
    return parts;
  }

  function draw(picture) {
    const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
    canvas.getContext("2d").drawImage(picture, 0, 0);
    picture.close();
    return canvas;
  }

  // Steam's server refuses WebP (HTTP 400), so it becomes a PNG: no quality lost, and only the pixels are kept.
  // Known by its content, browsers also save WebP as .jpg.
  async function withoutWebp(shot) {
    if (!/^RIFF[^]{4}WEBP/.test(String.fromCharCode(...new Uint8Array(shot.bytes).subarray(0, 12)))) return shot;
    const canvas = draw(await createImageBitmap(new Blob([shot.bytes], { type: "image/webp" })));
    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("the WebP picture cannot be converted");
    return { ...shot, name: shot.name.replace(/\w+$/, "png"), bytes: await png.arrayBuffer() };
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

  const MIME = { png: "image/png", avif: "image/avif" };
  const MAX_BYTES = 100 * 1024 * 1024;
  // not worth retrying by itself; the reason picks the notice, see FAILURES
  const final = (message, reason) => Object.assign(new Error(message), { final: true, reason });

  // Steam disables its own button for limited accounts and for games that forbid uploads.
  async function checkAllowed(strGameID) {
    if (window.App?.GetCurrentUser?.()?.bIsLimited) throw final("limited Steam account", "limited");
    const appId = Number(strGameID);
    if (!(appId > 0 && appId < 2 ** 32)) return; // non-Steam shortcut
    const details = await new Promise(resolve => {
      let sub;
      const done = d => { clearTimeout(timer); resolve(d); setTimeout(() => { try { sub?.unregister?.(); } catch {} }); };
      const timer = setTimeout(done, 5000);
      sub = SteamClient.Apps.RegisterForAppDetails(appId, done);
    });
    if (details?.bDisableUserMediaUpload) throw final("this game does not allow uploads", "blocked");
  }

  const CHUNK = 3 * 1024 * 1024; // same as in main.lua

  async function readFile(method, args) {
    const parts = [];
    let size = 0, part;
    do {
      const reply = await within(window.Millennium.callServerMethod(NAME, method, {
        payload: JSON.stringify({ ...args, offset: size }),
      }), 15000, method);
      const text = String(reply).replace(/^"|"$/g, ""); // Millennium returns strings with their quotes
      if (text === "!gone") throw final("the picture was deleted", "gone");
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
      const bytes = await readFile("read_png", { path: `${dir.replace(/[\\/]+$/, "")}\\${name}` });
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

  // Same result as Steam's own shot, for a picture of a game outside Steam.
  async function readOutside({ link, outside, details, chosen }) {
    const path = fromHex(outside);
    const bytes = chosen ? await readFile("read_chosen", { path }) : await readFile("read_picture", { folder: link.path, name: toHex(path.slice(link.path.length + 1)), created: details.nCreated });
    if (!bytes.length) throw new Error("the picture cannot be read yet");
    // not its own name: Xbox Game Bar puts the title of the window in it, and Steam and the log need none
    return { name: `picture.${path.split(".").pop().toLowerCase()}`, bytes: bytes.buffer };
  }

  async function readShot(strGameID, hHandle) {
    const { Screenshots } = SteamClient;
    const [shot, path] = await within(Promise.all([
      Screenshots.GetLocalScreenshotByHandle(strGameID, hHandle),
      Screenshots.GetLocalScreenshotPath(strGameID, hHandle),
    ]), 10000, "screenshot info");
    const name = fileName(path);
    const lossless = await losslessCopy(strGameID, name).catch(e => { log(`PNG copy: ${e?.message ?? e}`); });
    return { width: shot.nWidth, height: shot.nHeight, ...(lossless ?? { name, bytes: await readJpeg(shot) }) };
  }

  const account = () => window.App?.GetCurrentUser?.()?.strSteamID;

  async function send(job) {
    const { strGameID, hHandle } = job.details;
    const checkStill = async () => {
      const now = await excludedGames();
      if (account() !== job.owner) throw final("the Steam account changed", "account");
      if (job.outside && !job.chosen && !linked?.includes(job.link)) throw final("folder no longer linked", "excluded");
      if (now.includes(strGameID) || job.serial < cancelled.get(strGameID)) throw final("excluded game", "excluded");
    };
    await checkStill();
    await checkAllowed(strGameID);
    const machine = await within(SteamClient.Auth.GetLocalHostname(), 5000, "hostname").catch(() => "");
    let { name, bytes, width, height } = await withoutWebp(job.outside ? await readOutside(job) : await readShot(strGameID, hHandle));
    const type = MIME[name.split(".").pop().toLowerCase()] ?? "image/jpeg";
    if (bytes.byteLength > MAX_BYTES) throw final("larger than 100 MB", "big");
    const file = new Blob(stripMetadata(bytes), { type });
    addThumbnail(job.item, file).catch(e => log(`thumbnail: ${e?.message ?? e}`));

    if (!(width > 0 && height > 0)) {
      const picture = await createImageBitmap(file);
      ({ width, height } = picture);
      picture.close?.();
    }

    const common = {
      file_name: `${performance.now()}_${name}`,
      file_sha: Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join(""),
      file_image_width: width,
      file_image_height: height,
      file_type: type,
    };
    await checkStill();
    const begin = await post("begin", `beginfileupload/?l=${lang}`, { ...common, file_size: file.size });
    const r = begin?.result;
    if (!r) throw new Error(`begin: ${begin?.message ?? "refused"}`);

    const commit = (success, ms) => post("commit", "commitfileupload/", {
      ...common, success, ugcid: r.ugcid, timestamp: begin.timestamp, hmac: begin.hmac,
      bucket: 3, media_type: 2, ...(job.outside ? {} : { content_game_id: strGameID }), machine_name: machine,
    }, ms);
    const headers = {};
    for (const h of r.request_headers) if (!/^(host|content-length)$/i.test(h.name)) headers[h.name] = h.value;
    const doubted = job.entry?.state === "u"; // an earlier attempt may have arrived, so only a click may send it again
    try {
      if (!r.use_https) throw final("Steam offered an unencrypted upload");
      const put = await fetch(`https://${r.url_host}${r.url_path}`, { method: "PUT", headers, body: file, signal: AbortSignal.timeout(180000) });
      if (!put.ok) throw new Error(`upload: HTTP ${put.status}`);
      await mark(job, "u"); // on disk first: if Steam closes now, nobody knows whether it was sent
      if (job.entry && savedText.split(";").includes(line(job.entry, "w"))) throw new Error("the waiting list cannot be saved"); // a restart would send it twice
      await checkStill(); // again: the upload may take minutes, and only the commit sends it to the phone
    } catch (e) {
      if (!doubted && job.entry?.state === "u") await mark(job, "w");
      await commit(0, 10000).catch(() => {});
      throw e;
    }
    // Steam may have accepted this even if the reply is lost, so a retry could send it twice.
    const reply = await commit(1).catch(e => { throw final(e.message, "unsure"); });
    if (!doubted && reply && (reply.success ?? 1) != 1) await mark(job, "w");
    if (!reply || (reply.success ?? 1) != 1) throw final(`Steam did not confirm: ${reply?.message ?? "unreadable reply"}`, reply ? undefined : "unsure");
    return name;
  }

  const callLua = async (method, args = {}, ms = 40000) =>
    String(await within(window.Millennium.callServerMethod(NAME, method, args), ms, method)).replace(/^"|"$/g, "");

  // Unsent screenshots are kept in a file and picked up again after Steam restarts. Steam numbers its screenshots
  // anew at every start, so an entry holds the file name instead of the handle:
  // <w = waiting, u = maybe sent>|<Steam account>|<game>|<creation time>|<file name>
  const ENTRY = /^[wu]\|\d+\|\d+\|\d+\|[\w.-]+$/;
  let entries = [], saving = Promise.resolve(), savedText = ""; // savedText: what is in the file now
  const line = (entry, state = entry.state) => [state, entry.owner, entry.game, entry.created, entry.name].join("|");

  async function loadEntries() {
    for (let i = 0; ; i++) {
      try {
        const oldest = Date.now() / 1000 - 7 * 24 * 3600;
        const text = await callLua("load_queue", {}, 5000);
        if (text === "error") throw new Error("cannot be read");
        savedText = text;
        entries = text.split(";").filter(line => ENTRY.test(line)).map(line => {
          const [state, owner, game, created, name] = line.split("|");
          return { state, owner, game, created: Number(created), name };
        }).filter(entry => entry.created > oldest);
        return [...entries];
      } catch (e) {
        if (i === 4) throw e;
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }
  let loaded; // set by register(); nothing is saved before it succeeds, that would wipe the file

  const save = () => saving = saving.then(async () => {
    const text = entries.slice(-500).map(entry => line(entry)).join(";");
    if (await callLua("save_queue", { text }, 5000) !== "ok") throw new Error("not saved");
    savedText = text;
  }).catch(e => log(`waiting list: ${e?.message ?? e}`));

  // Pictures from outside Steam have no game or handle: their game is "0", their name is the whole path in hex.
  const OUTSIDE = "0";
  const toHex = text => Array.from(new TextEncoder().encode(text), byte => byte.toString(16).padStart(2, "0")).join("");
  const inFolder = (hex, link) => hex.startsWith(toHex(link.path + "\\"));
  const fromHex = hex => new TextDecoder().decode(Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16)));
  const fileName = path => path.split(/[\\/]/).pop();

  async function remember(job) {
    const { strGameID: game, hHandle, nCreated: created } = job.details;
    try {
      await loaded;
      const name = job.outside ?? fileName(await within(SteamClient.Screenshots.GetLocalScreenshotPath(game, hHandle), 5000, "screenshot path"));
      const entry = { state: "w", owner: job.owner, game, created, name };
      if (!ENTRY.test(Object.values(entry).join("|"))) throw new Error("unexpected screenshot details");
      entries.push(job.entry = entry);
      await save();
    } catch (e) { log(`will not survive a restart: ${e?.message ?? e}`); }
  }

  async function mark(job, state) {
    if (!job.entry) return;
    job.entry.state = state;
    await save();
  }

  function forget(job) {
    const at = entries.indexOf(job.entry);
    if (at >= 0) { entries.splice(at, 1); save(); }
  }

  async function resume() {
    try {
      const old = await loaded;
      while (!account()) await new Promise(r => setTimeout(r, 5000)); // not signed in yet
      const mine = old.filter(entry => entry.owner === account() && entries.includes(entry)); // not dropped on the settings page meanwhile
      if (!mine.length) return;
      const links = await linkedFolders().catch(() => null);
      for (const entry of links ? mine.filter(entry => entry.game === OUTSIDE) : []) {
        const link = links.find(link => link.owner === entry.owner && inFolder(entry.name, link));
        const job = { details: { strGameID: OUTSIDE, nCreated: entry.created }, outside: entry.name, link, owner: entry.owner, tries: 0, serial: serial++, entry };
        if (link && entry.state === "w") { enqueue(job); continue; }
        forget(job);
        if (link) reportFailure(job, "unsure");
      }
      const { Screenshots } = SteamClient, count = await Screenshots.GetAllAppsLocalScreenshotsCount();
      const shots = count ? await Screenshots.GetAllAppsLocalScreenshotsRange(0, count - 1) : [];
      for (const entry of mine) {
        for (const { strGameID, hHandle, nCreated } of shots) {
          if (strGameID !== entry.game || nCreated !== entry.created) continue;
          if (fileName(await Screenshots.GetLocalScreenshotPath(strGameID, hHandle)) !== entry.name) continue;
          const job = { details: { strGameID, hHandle }, owner: entry.owner, tries: 0, serial: serial++, entry };
          if (entry.state === "w") enqueue(job);
          else { forget(job); reportFailure(job, "unsure"); } // asked once, only a click may send it again
          break;
        }
        // one that was not found has been deleted; its entry goes when it is a week old
      }
    } catch (e) { log(`waiting list: ${e?.message ?? e}`); }
  }

  // Two uploads at a time; a screenshot waiting to be retried does not hold up the others.
  // The latest pictures for the Shotlink window, newest first.
  // shortcut: in memory only, so the list starts empty with Steam; save it when someone misses it.
  let recent = [];
  const watchers = new Set();
  const changed = () => watchers.forEach(redraw => redraw({}));

  // One item per picture, shared by all its attempts. state: "busy", "sent" or why it failed, see FAILURES.
  function track(job, state) {
    if (!job.item) {
      job.item = { job, id: serial++, onSent: [] };
      recent = [job.item, ...recent].slice(0, 8);
    }
    job.item.state = state;
    if (state === "excluded" || state === "gone" || state === "account") recent = recent.filter(item => item !== job.item);
    changed();
  }

  async function addThumbnail(item, file) {
    if (item.image) return;
    item.image = draw(await createImageBitmap(file, { resizeWidth: 320, resizeQuality: "medium" })).toDataURL("image/jpeg", 0.8);
    changed();
  }

  // A click on the notice or in the window: one attempt, and never a second one next to a running or finished one.
  function sendAgain(job, onSent) {
    const { state } = job.item;
    if (state === "sent") return onSent?.();
    if (onSent) job.item.onSent.push(onSent);
    if (state === "failed" || state === "unsure") enqueue({ ...job, tries: RETRY_AFTER.length });
  }

  const RETRY_AFTER = [5000, 30000, 300000];
  const waiting = [];
  let running = 0;

  async function pump() {
    if (running >= 2 || !waiting.length) return;
    running++;
    const job = waiting.shift();
    try {
      log(`sent ${await send(job)}`);
      forget(job);
      track(job, "sent");
      for (const onSent of job.item.onSent.splice(0)) onSent();
    }
    catch (e) {
      if (["limited", "blocked", "big", "excluded", "gone"].includes(e?.reason)) forget(job); // would fail again after a restart
      const wait = e?.final ? undefined : RETRY_AFTER[job.tries++];
      log(`failed: ${e?.message ?? e}${wait ? `, retrying in ${wait / 1000}s` : ", gave up"}`);
      if (wait) setTimeout(() => enqueue(job), wait);
      else {
        job.item.onSent = [];
        reportFailure(job, e?.reason);
      }
    } finally {
      running--;
      pump();
    }
  }

  function enqueue(job) {
    track(job, "busy");
    waiting.push(job);
    pump();
  }

  // A toast in Millennium's own style whose text follows its state: it stays on screen after a click,
  // and the next one waits behind it. title and body are functions, redraw() shows their new text.
  function liveToast({ language, title, body, icon, onClick }) {
    const { toaster, IconsModule } = window.MILLENNIUM_API, React = window.SP_REACT;
    const dir = language === "ar" ? "rtl" : "ltr", watchers = new Set();
    function Live({ text }) {
      const redraw = React.useState()[1];
      React.useEffect(() => { watchers.add(redraw); return () => watchers.delete(redraw); }, []);
      return React.createElement("span", { dir }, text());
    }
    return {
      redraw: () => watchers.forEach(redraw => redraw({})),
      show: () => toaster.toast({
        title: React.createElement(Live, { text: title }), body: React.createElement(Live, { text: body }), duration: 10000, onClick,
        logo: IconsModule?.[icon] && React.createElement(IconsModule[icon]),
      }),
    };
  }

  const noticeLanguage = async () => await callLua("notice_language").catch(() => "") === "ar" ? "ar" : "en";

  // Failure notice. Screenshots that fail for the same reason around the same time share one.
  const FAILURES = {
    ar: {
      title: n => n === 1 ? "الصورة ما انرسلت" : n === 2 ? "صورتين ما انرسلت" : `${n} ${n % 100 > 2 && n % 100 < 11 ? "صور" : "صورة"} ما انرسلت`,
      doubt: n => n === 1 ? "ما تأكد وصول الصورة" : `ما تأكد وصول الصور (${n})`,
      failed: "اضغط لإعادة الإرسال", unsure: "شيك جوالك، وإذا ما وصلت اضغط هنا",
      limited: "حساب Steam محدود", blocked: "اللعبة ما تسمح بالإرسال", big: "الحجم أكبر من 100 ميجا",
      busy: "جاري الإرسال...", sent: "تم الإرسال",
    },
    en: {
      title: n => n === 1 ? "Screenshot not sent" : `${n} screenshots not sent`,
      doubt: n => n === 1 ? "Screenshot may not have arrived" : `${n} screenshots may not have arrived`,
      failed: "Click to try again", unsure: "Check your phone. Not there? Click",
      limited: "Your Steam account is limited", blocked: "This game does not allow it", big: "Larger than 100 MB",
      busy: "Sending...", sent: "Sent",
    },
  };
  const gathering = new Map(); // reason -> notice that still takes more screenshots
  const told = new Set();

  function reportFailure(job, reason = "failed") {
    track(job, reason);
    if (reason === "excluded" || reason === "gone" || job.owner !== account()) return; // the one signed in now cannot do anything about it
    if (reason === "limited" || reason === "blocked") { // true for every screenshot, so said once
      const key = reason === "limited" ? `${reason} ${job.owner}` : `${reason} ${job.details.strGameID}`;
      if (told.has(key)) return;
      told.add(key);
    }
    const open = gathering.get(reason);
    if (open) { if (!open.jobs.some(other => other.item === job.item)) open.jobs.push(job); open.redraw?.(); return; }
    const notice = { jobs: [job] };
    gathering.set(reason, notice);
    setTimeout(() => showFailure(reason, notice).catch(e => {
      gathering.delete(reason);
      log(`failure notice: ${e?.message ?? e}`);
    }), 8000); // by then Steam's own "Screenshot Taken" is gone; stacked on it, ours would vanish with it
  }

  async function showFailure(reason, notice) {
    const language = await noticeLanguage(), texts = FAILURES[language];
    const jobs = notice.jobs = notice.jobs.filter(job => job.item.state === reason); // the others were sent again in the window
    if (!jobs.length) return gathering.delete(reason);
    const close = () => { if (gathering.get(reason) === notice) gathering.delete(reason); };
    let state = reason;
    const toast = liveToast({
      language, icon: "ExclamationPoint", title: () => state === "busy" || state === "sent" ? "Shotlink" : (reason === "unsure" ? texts.doubt : texts.title)(jobs.length), body: () => texts[state],
      onClick() {
        if (state !== "failed" && state !== "unsure") return;
        close();
        const open = jobs.filter(job => ["failed", "unsure", "busy", "sent"].includes(job.item.state)); // not those excluded since
        if (!open.length) return;
        state = "busy";
        toast.redraw();
        let left = open.length;
        const onSent = () => { if (!--left) { state = "sent"; toast.redraw(); } };
        for (const job of open) sendAgain(job, onSent); // if one fails again, a new notice offers the next attempt
      },
    });
    notice.redraw = toast.redraw;
    toast.show();
    const playing = () => window.SteamUIStore?.RunningApps?.length, inGame = playing();
    setTimeout(() => {
      close();
      // Steam's bell does not list plugin toasts, so what was missed during a game is reported again,
      // all in one notice, when the game is closed.
      if (!inGame || (reason !== "failed" && reason !== "unsure")) return;
      const waitForExit = setInterval(() => {
        if (state === reason && playing()) return;
        clearInterval(waitForExit);
        if (state !== reason) return;
        state = "missed"; // the new notice has these screenshots now
        for (const job of jobs) if (job.item.state === reason) reportFailure(job, reason);
      }, 5000);
    }, 10000);
  }

  // Settings page: Millennium > Plugins > Shotlink > Configure.
  let pausedUntil = 0; // only in memory, so that nobody stays paused for good without noticing
  const pauses = []; // all of them since Steam started: folders are looked through a little later
  let excluded; // game ids, kept in Millennium's own plugin settings
  let serial = 0; // numbers the screenshots
  const cancelled = new Map(); // game id -> serial at its exclusion: older ones stay unsent even if it is removed again

  // Throws when the list cannot be read: that screenshot is then retried and reported like any other failure
  // instead of being sent from a game that may be excluded.
  async function excludedGames() {
    if (!excluded) {
      const api = window.MILLENNIUM_API;
      if (!api) throw new Error("Millennium is not ready");
      const saved = api.pluginConfig ? await within(api.pluginConfig.get(NAME, "excluded"), 5000, "settings") : "";
      excluded ??= String(saved ?? "").split(",").filter(id => /^\d+$/.test(id));
    }
    return excluded;
  }

  let changing = Promise.resolve();
  const changeExcluded = change => changing = changing.catch(() => {}).then(async () => { // one at a time, for quick clicks
    const ids = change(await excludedGames());
    await within(window.MILLENNIUM_API.pluginConfig.set(NAME, "excluded", ids.join(",")), 5000, "settings");
    const added = ids.filter(id => !excluded.includes(id));
    excluded = ids;
    await cancel(added);
  });

  async function cancel(ids) {
    for (const id of ids) cancelled.set(id, serial);
    if (entries.some(entry => ids.includes(entry.game))) {
      entries = entries.filter(entry => !ids.includes(entry.game));
      await save();
    }
  }

  // The folders with pictures of games outside Steam, saved as <Steam account>|<path> and joined with ";":
  // another account on this PC must not get these pictures on its phone.
  // Only pictures made while Steam is open are sent, so each start begins at its own time.
  let linked; // undefined = not read yet
  const started = Date.now();
  const newLink = (owner, path, from = Date.now()) => ({ owner, path, since: from, from });
  async function linkedFolders() {
    if (!linked) {
      const api = window.MILLENNIUM_API;
      if (!api) throw new Error("Millennium is not ready");
      const saved = api.pluginConfig ? await within(api.pluginConfig.get(NAME, "folder"), 5000, "settings") : "";
      linked ??= String(saved ?? "").split(";").map(line => /^(\d+)\|([^|]+)$/.exec(line)).filter(Boolean)
        .map(([, owner, path]) => newLink(owner, decodeURIComponent(path), started));
    }
    return linked;
  }

  const changeFolders = change => changing = changing.catch(() => {}).then(async () => {
    const links = change(await linkedFolders()), removed = linked.filter(link => !links.includes(link));
    const text = links.map(link => `${link.owner}|${encodeURIComponent(link.path)}`).join(";");
    await within(window.MILLENNIUM_API.pluginConfig.set(NAME, "folder", text), 5000, "settings");
    linked = links;
    const kept = entries.filter(entry => entry.game !== OUTSIDE || !removed.some(link => link.owner === entry.owner && inFolder(entry.name, link)));
    if (kept.length < entries.length) {
      entries = kept;
      await save();
    }
    watchFolders();
  });

  const addFolder = path => changeFolders(links => {
    const own = links.filter(link => link.owner === account()).map(link => link.path.toLowerCase()), added = path.toLowerCase();
    if (own.includes(added)) return links;
    // one inside another would send its pictures twice
    if (own.some(other => added.startsWith(other + "\\") || other.startsWith(added + "\\"))) throw Object.assign(new Error("overlaps a linked folder"), { overlap: true });
    return [...links, newLink(account(), path)];
  });

  // One picture picked by hand, however old. It is not on the waiting list: closing Steam drops it.
  function sendChosen(path) {
    enqueue({ details: { strGameID: OUTSIDE }, outside: toHex(path), chosen: true, owner: account(), tries: 0, serial: serial++ });
  }

  const STEAM_NAME = /^(\d+_)?\d{14}_\d+\.\w+$/; // Steam's own screenshots are already sent
  const seen = new Set();
  let watching = false;

  async function watchFolders() {
    if (watching) return;
    watching = true;
    for (const link of await linkedFolders().catch(e => { log(`folders: ${e?.message ?? e}`); }) ?? []) {
      if (link.owner !== account()) continue;
      try {
        await lookInto(link);
        link.problem = undefined;
      } catch (e) {
        const problem = String(e?.message ?? e);
        if (problem !== link.problem) log(`folder: ${link.problem = problem}`); // once, not every 5 seconds
      }
    }
    watching = false;
    if (!linked || linked.length) setTimeout(watchFolders, 5000);
  }

  async function lookInto(link) {
    await loaded.catch(() => {});
    // one minute back: some programs write elsewhere first and then move the finished picture here
    const since = Math.max(link.from, link.since - 60000, Date.now() - 7 * 24 * 3600 * 1000);
    const reply = await callLua("new_pictures", { payload: JSON.stringify({ folder: link.path, since }) });
    if (!/^\d+(;\d+\|\d+\|[0-9a-f]+)*$/.test(reply)) throw new Error(`cannot be read (${reply.slice(0, 60)})`);
    if (!linked.includes(link)) return; // removed meanwhile
    const [until, ...files] = reply.split(";"), jobs = [];
    for (const file of files) {
      const [written, made, inside] = file.split("|"), name = toHex(link.path + "\\") + inside, nCreated = Math.floor(made / 1000);
      if (seen.has(written + name)) continue;
      seen.add(written + name);
      if (entries.some(entry => entry.game === OUTSIDE && entry.name === name && entry.created === nCreated)) continue;
      const taken = Math.min(written, made); // a copy is made later than it was written, an edited picture earlier
      if (taken <= link.from || pauses.some(pause => taken >= pause.from && taken <= pause.until) || STEAM_NAME.test(fileName(fromHex(name)))) continue;
      jobs.push({ details: { strGameID: OUTSIDE, nCreated }, outside: name, link, owner: link.owner, tries: 0, serial: serial++ });
    }
    for (const job of jobs) { await remember(job); enqueue(job); }
    link.since = Math.max(link.since, Number(until));
  }

  const SETTINGS = {
    ar: {
      sending: "إرسال الصور", on: "شغال", hour: "موقف لمدة ساعة", restart: "موقف لين أعيد تشغيل Steam",
      onNote: "الصور اللي تتصور وقت الإيقاف ما تنرسل أبدا", hourNote: time => `موقف، يرجع لحاله الساعة ${time}`,
      restartNote: "موقف، يرجع لحاله إذا أعدت تشغيل Steam",
      games: "ألعاب ما تنرسل صورها", add: "أضف لعبة", gamesNote: "آخر ألعابك فوق", remove: "شيل",
      folder: "صور الألعاب من برا Steam", choose: "أضف مجلد", folderNote: "أضف المجلد اللي تنحفظ فيه صورها، وتقدر تضيف أكثر من واحد",
      folderOn: "أي صورة جديدة تنزل هنا وSteam مفتوح تنرسل لجوالك، حتى لو مو من لعبة", folderOverlap: "متداخل مع مجلد مضاف، شيل المضاف أول", open: "نافذة Shotlink",
      latest: "آخر الصور", none: "الصور اللي تاخذها تطلع هنا", again: "أعد الإرسال", old: "أرسل صورة قديمة", oldNote: "اختر أي صورة من جهازك، وتطلع حالتها فوق", oldPick: "اختر صورة", oldBad: "اختر صورة PNG أو JPG أو WebP من قرص في جهازك",
      state: { busy: "جاري الإرسال", sent: "انرسلت", failed: "ما انرسلت", unsure: "ما تأكد وصولها" }, folderBad: "اختر مجلد الصور نفسه، مو القرص كامل", error: "ما انحفظ، جرب مرة ثانية",
    },
    en: {
      sending: "Sending screenshots", on: "On", hour: "Paused for 1 hour", restart: "Paused until Steam restarts",
      onNote: "Screenshots taken while paused are never sent", hourNote: time => `Paused, resumes by itself at ${time}`,
      restartNote: "Paused, resumes when Steam restarts",
      games: "Never send from these games", add: "Add a game", gamesNote: "Your latest games come first", remove: "Remove",
      folder: "Games outside Steam", choose: "Add a folder", folderNote: "Add the folder where their screenshots are saved. You can add several",
      folderOn: "Every new picture made here while Steam is open is sent to your phone, even if it is not from a game", folderOverlap: "It overlaps a folder in the list. Remove that one first", open: "Shotlink window",
      latest: "Latest pictures", none: "Pictures you take appear here", again: "Send again", old: "Send an old picture", oldNote: "Choose any picture on this PC. Its status appears above", oldPick: "Choose a picture", oldBad: "Choose a PNG, JPG or WebP picture from a drive on this PC",
      state: { busy: "Sending", sent: "Sent", failed: "Not sent", unsure: "May not have arrived" }, folderBad: "Choose the screenshot folder itself, not a whole drive", error: "Not saved, please try again",
    },
  };

  async function addSettings() {
    for (let i = 0; !(window.MILLENNIUM_API?.pluginConfig && window.SP_REACT); i++) {
      if (i === 60) throw new Error("not available in this version of Millennium");
      await new Promise(r => setTimeout(r, 1000));
    }
    const { Field, Dropdown, DialogButton, IconsModule } = window.MILLENNIUM_API, React = window.SP_REACT, h = React.createElement;
    const language = await noticeLanguage(), texts = SETTINGS[language];
    const say = text => h("span", { dir: language === "ar" ? "rtl" : "ltr" }, text);

    const button = (label, onClick) => h(DialogButton, { key: label, style: { width: "auto", padding: "0 16px" }, onClick }, say(label));

    function Settings({ inWindow }) {
      const redraw = React.useState()[1], [failed, setFailed] = React.useState(false), [folderError, setFolderError] = React.useState(""), [oldBad, setOldBad] = React.useState(false);
      React.useEffect(() => {
        Promise.all([excludedGames(), linkedFolders()]).then(() => redraw({}), () => setFailed(true));
        watchers.add(redraw);
        return () => watchers.delete(redraw);
      }, []);
      const left = pausedUntil - Date.now(), mode = left <= 0 ? "on" : left === Infinity ? "restart" : "hour";
      React.useEffect(() => {
        const timer = mode === "hour" && setTimeout(() => redraw({}), left);
        return () => clearTimeout(timer);
      }, [pausedUntil]);
      const note = mode === "hour"
        ? texts.hourNote(new Date(pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : texts[mode + "Note"];
      const pause = ({ data }) => {
        const now = Date.now(), last = pauses.at(-1);
        if (last?.until > now) last.until = now;
        pausedUntil = data === "on" ? now : data === "restart" ? Infinity : now + 3600 * 1000;
        if (pausedUntil > now) pauses.push({ from: now, until: pausedUntil });
        changed();
      };
      const change = edit => changeExcluded(edit).then(() => { setFailed(false); redraw({}); }, e => { log(`settings: ${e?.message ?? e}`); setFailed(true); });

      const mine = (linked ?? []).filter(link => link.owner === account());
      const settle = done => done.then(() => { setFolderError(""); redraw({}); }, e => { log(`settings: ${e?.message ?? e}`); setFolderError(e?.overlap ? texts.folderOverlap : texts.error); });
      const pick = async options => {
        const picked = await Promise.resolve(SteamClient.System.OpenFileDialog(options)).catch(() => ""); // rejects when closed
        return String(picked || "").replace(/\//g, "\\").replace(/\\+$/, "");
      };
      const chooseFolder = async () => {
        const path = await pick({ strTitle: texts.choose, strInitialFile: mine.at(-1)?.path ?? "", bChooseDirectory: true });
        if (!path) return;
        if (!/^[a-z]:\\./i.test(path)) return setFolderError(texts.folderBad);
        await settle(addFolder(path));
      };
      const chooseOld = async () => {
        const path = await pick({ strTitle: texts.old, strInitialFile: "", rgFilters: [{ strFileTypeName: "PNG, JPG, WebP", rFilePatterns: ["*.png", "*.jpg", "*.jpeg", "*.webp"], bUseAsDefault: true }] });
        if (!path) return;
        const good = /^[a-z]:\\.*\.(png|jpe?g|webp)$/i.test(path);
        setOldBad(!good);
        if (good) sendChosen(path);
      };

      const all = window.appStore?.allApps ?? [], ids = excluded ?? [];
      const played = all.filter(app => app.rt_last_time_played > 0).sort((a, b) => b.rt_last_time_played - a.rt_last_time_played);
      const choices = [...new Set([...(window.SteamUIStore?.RunningApps ?? []), ...played])].filter(app => !ids.includes(String(app.gameid)));
      const row = (key, label, description, options, selectedOption, onChange) =>
        h(Field, { key, childrenLayout: inWindow ? "inline" : "below", label: say(label), description: say(description) },
          h(Dropdown, { rgOptions: options, selectedOption, strDefaultLabel: texts.add, onChange }));
      return h("div", null, ...(update ? [updateRow()] : []), ...(inWindow ? [latest(all),
        h(Field, { key: "old", label: say(texts.old), description: say(oldBad ? texts.oldBad : texts.oldNote) }, button(texts.oldPick, chooseOld))] : []),
        row("pause", texts.sending, note, ["on", "hour", "restart"].map(data => ({ data, label: say(texts[data]) })), mode, pause),
        row("games", texts.games, failed ? texts.error : texts.gamesNote,
          excluded ? choices.slice(0, 100).map(app => ({ data: String(app.gameid), label: app.display_name })) : [],
          null, ({ data }) => change(now => [...new Set([...now, data])])),
        ...ids.map(id => h(Field, { key: id, label: all.find(app => String(app.gameid) === id)?.display_name ?? `#${id}` },
          button(texts.remove, () => change(now => now.filter(other => other !== id))))),
        h(Field, { key: "folder", label: say(texts.folder), description: say(folderError || (mine.length ? texts.folderOn : texts.folderNote)) }, button(texts.choose, chooseFolder)),
        ...mine.map((link, i) => h(Field, { key: `linked${i}`, label: link.path },
          button(texts.remove, () => settle(changeFolders(links => links.filter(other => other !== link)))))));
    }

    function updateRow() {
      const [text, label] = TEXTS[language][update.state](update.version);
      return h(Field, { key: "update", label: say(TEXTS[language].title), description: say(text) }, label && button(label, continueUpdate));
    }

    function latest(apps) {
      const items = recent.filter(item => item.job.owner === account());
      const name = ({ details, outside }) => outside
        ? fileName(fromHex(outside)).replace(/( \d+_\d+_\d{4} .*)?\.\w+$/, "") // Xbox Game Bar: <window> <date> <time>
        : apps.find(app => String(app.gameid) === details.strGameID)?.display_name ?? "Steam";
      const cut = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
      return h("section", { key: "latest", style: { marginBottom: "12px" } },
        h("div", { key: "title", style: { color: "#fff", marginBottom: "8px" } }, say(texts.latest)),
        items.length ? h("div", { key: "items", style: { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "10px" } }, ...items.map(({ id, job, state, image }) =>
          h("figure", { key: id, style: { margin: 0, fontSize: "12px" } },
            h("div", { key: "image", style: { height: "72px", borderRadius: "3px", background: `#0e141b ${image ? `url(${image})` : ""} center / cover` } }),
            h("div", { key: "name", dir: "auto", title: name(job), style: { ...cut, marginTop: "4px" } }, name(job)),
            h("div", { key: "state", style: { color: state === "sent" ? "#8fd16a" : state === "busy" ? "#8b929a" : "#ff9d76" } }, say(texts.state[state] ?? FAILURES[language][state])),
            ...(state === "failed" || state === "unsure" ? [button(texts.again, () => sendAgain(job))] : [])))) : say(texts.none));
    }

    (window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS ||= {})[NAME] =
      { title: "Shotlink", icon: IconsModule?.Settings && h(IconsModule.Settings), content: h(Settings) };
    addButton(texts.open, TEXTS[language].title, () => h("div", { dir: language === "ar" ? "rtl" : "ltr" },
      h("div", { style: { fontSize: "22px", fontWeight: 700, color: "#fff", marginBottom: "12px" } }, "Shotlink"), h(Settings, { inWindow: true })));
  }

  // The button in Steam's title bar. Steam redraws that bar and may recreate the window, so it is looked after.
  function addButton(label, updateLabel, content) {
    const { findClassModule, showModal, ModalRoot } = window.MILLENNIUM_API, h = window.SP_REACT.createElement;
    const classes = findClassModule?.(names => names.TitleBarControls && names.AccountMenu);
    if (!classes || !showModal || !ModalRoot) return log("no button in this version of Steam, the settings page still works");
    const Window = ({ closeModal }) => h(ModalRoot, { closeModal, onCancel: closeModal }, content());
    hasButton = true;
    const drawButton = button => {
      const text = update ? updateLabel : label;
      if (button.title === text) return;
      button.title = text;
      button.setAttribute("aria-label", text);
      button.innerHTML = `<svg class="${classes.Icon}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="6" y="1.5" width="12" height="21" rx="2.5"/><path d="M12 6v9m-3-3 3 3 3-3"/></svg>`
        + (update ? `<span style="position:absolute;top:3px;right:9px;width:9px;height:9px;border-radius:50%;background:#ff5a4f"></span>` : "");
    };
    let shown;
    setInterval(() => {
      const steam = window.g_PopupManager?.GetExistingPopup("SP Desktop_uid0")?.m_popup, bar = steam?.document?.querySelector(`.${classes.TitleBarControls}`);
      if (!bar) return;
      const present = bar.querySelector("#shotlink-button");
      if (present) return drawButton(present);
      const button = steam.document.createElement("div");
      Object.assign(button, { id: "shotlink-button", className: classes.Button, tabIndex: 0 });
      Object.assign(button.style, { width: "48px", height: "24px", marginRight: "8px", display: "flex", alignItems: "center", justifyContent: "center", background: "#3d445099", position: "relative" });
      button.setAttribute("role", "button");
      drawButton(button);
      const show = () => {
        try { shown?.Close(); } catch {} // one at a time; it may be gone already
        shown = showModal(h(Window), steam, { strTitle: "Shotlink", popupWidth: 680, popupHeight: 640 });
      };
      button.addEventListener("click", show);
      button.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); show(); } });
      bar.prepend(button);
    }, 2000);
  }

  // Updates. Millennium only announces plugins from its store.
  // The download, its signature check and the installation are in main.lua.
  const DOWNLOAD = "https://github.com/Ramix31/shotlink/releases/latest";
  const TEXTS = { // state: [what is shown, the button]
    ar: {
      title: "تحديث Shotlink", offer: v => [`نزل ${v}`, "حدّث الحين"], busy: () => ["جاري التحديث..."],
      done: () => ["تم. يشتغل بعد إعادة تشغيل Steam", "أعد تشغيل Steam"], game: () => ["اقفل اللعبة أول", "أعد تشغيل Steam"], failed: () => ["ما كمل التحديث", "حمّله بنفسك"],
    },
    en: {
      title: "Shotlink update", offer: v => [`${v} is out`, "Update now"], busy: () => ["Updating..."],
      done: () => ["Done. It starts working when Steam restarts", "Restart Steam"], game: () => ["Close your game first", "Restart Steam"], failed: () => ["The update failed", "Download it"],
    },
  };
  let update; // { version, state, since } once there is one: a dot on the button in the title bar and a row in the window
  let hasButton = false; // a later Steam may have no place for the button; only then a notice tells about the update

  async function continueUpdate() {
    if (Date.now() - update.since < 1000) return; // a double click must not also restart Steam
    const set = state => { Object.assign(update, { state, since: Date.now() }); changed(); };
    if (update.state === "offer") {
      set("busy");
      const result = await callLua("install_update").catch(e => { log(`update: ${e?.message ?? e}`); });
      set(result === "ok" ? "done" : "failed");
    } else if (update.state === "done" || update.state === "game") {
      if (window.SteamUIStore?.RunningApps?.length) set("game");
      else SteamClient.User.StartRestart(false);
    } else if (update.state === "failed") SteamClient.System.OpenInSystemBrowser(DOWNLOAD);
  }

  async function checkUpdate() {
    if (update) return; // another check would drop the package that main.lua holds for the click
    try {
      const version = await callLua("check_update");
      if (!/^\d+\.\d+\.\d+$/.test(version)) return;
      update = { version, state: "offer", since: 0 };
      changed();
      if (hasButton) return;
      const language = await noticeLanguage(), texts = TEXTS[language];
      const toast = liveToast({ language, icon: "Download", title: () => texts.title, body: () => texts[update.state](update.version).join(". "), onClick: continueUpdate });
      watchers.add(toast.redraw);
      toast.show();
    } catch (e) { log(`update check: ${e?.message ?? e}`); }
  }

  function register() {
    const sessions = window.SteamClient?.GameSessions;
    if (!sessions?.RegisterForScreenshotNotification) return false;
    loaded = loadEntries();
    loaded.catch(() => {}); // reported by whoever waits for it
    sessions.RegisterForScreenshotNotification(async e => {
      if (e.strOperation !== "written" || !e.details || Date.now() < pausedUntil) return;
      const job = { details: e.details, owner: account(), tries: 0, serial: serial++ };
      await remember(job);
      enqueue(job);
    });
    log("ready");
    watchFolders();
    addSettings().catch(e => log(`settings: ${e?.message ?? e}`));
    setTimeout(resume, 15000); // after Steam has settled
    setTimeout(checkUpdate, 15000);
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
