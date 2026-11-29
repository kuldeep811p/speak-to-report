/* Speak-to-Report citizen app: the whole flow works by speaking and listening.
   Speech uses the browser's built-in recognition and synthesis, so no API key is needed. */
(() => {
  const LANGS = { hi: { rec: "hi-IN", tts: "hi-IN" }, en: { rec: "en-IN", tts: "en-IN" } };
  const $ = (id) => document.getElementById(id);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ICONS = { road: "🕳️", streetlight: "💡", garbage: "🗑️", water: "💧", other: "📋" };

  let busy = false;
  let pending = null;     // the input the flow is currently waiting for
  let activeRec = null;   // the running speech recognition, if any
  let coords = null;
  let accuracy = null;
  let locState = "unknown";
  const GOOD_ACCURACY = 1000; // metres; a wider guess is treated as approximate

  const spell = (id) => String(id).split("").join(" ");

  // ---- Text the app says, per language ----
  const T = {
    hi: {
      greet: "बटन दबाइए और अपनी समस्या बताइए।",
      notClear: "मैं ठीक से सुन नहीं पाया। कृपया फोन के पास आकर दोबारा बोलिए।",
      askLandmark: "आप किस शहर या लैंडमार्क के पास हैं?",
      readback: (i) => `${i.summary_local}। इसे ${i.department_hi} को भेज रहा हूँ। क्या यह सही है?`,
      whatChange: "क्या बदलना है? दोबारा बताइए।",
      yesNoRepeat: "कृपया हाँ या नहीं कहिए।",
      cancelled: "ठीक है, शिकायत दर्ज नहीं की गई। आप फिर से कोशिश कर सकते हैं।",
      done: (id) => `आपकी शिकायत संख्या है ${spell(id)}। इसे संभालकर रखिए।`,
      askId: "अपनी शिकायत संख्या बोलिए।",
      noId: "मुझे यह शिकायत नहीं मिली।",
      error: "कुछ गड़बड़ हो गई। कृपया दोबारा कोशिश कीजिए।",
      noteLabel: (n) => `अधिकारी का संदेश: ${n}`,
      locOk: (d) => `📍 लोकेशन मिल गई (±${d})`,
      locCoarse: (d) => `📍 लोकेशन सिर्फ अंदाज़न मिली (±${d}), इसलिए सही नहीं है। कृपया अपना इलाका या लैंडमार्क बोलिए।`,
      locTrying: "📍 लोकेशन खोज रहा हूँ…",
      locBlocked: "📍 लोकेशन बंद है। ब्राउज़र में अनुमति दीजिए, या लैंडमार्क बोलिए।",
      locNone: "📍 लोकेशन नहीं मिली। लैंडमार्क बोलिए।",
      statusMsg: (c) => ({
        "New": `शिकायत ${spell(c.id)} दर्ज है और ${c.department_hi} को भेजी गई है।`,
        "In progress": `शिकायत ${spell(c.id)} पर काम चल रहा है।`,
        "Resolved": `आपकी शिकायत ${spell(c.id)} (${c.summary_local}) ठीक कर दी गई है।`,
      }[c.status]),
      ui: { ready: "तैयार", listening: "सुन रहा हूँ…", thinking: "समझ रहा हूँ…", speaking: "बोल रहा हूँ…",
            hint: "बटन दबाइए और अपनी समस्या बोलिए।", type: "या यहाँ लिखिए", send: "भेजें",
            yes: "हाँ", no: "नहीं", check: "मेरी शिकायत देखें", samples: "नमूना आज़माएँ:",
            noVoice: "आवाज़ पहचान के लिए Chrome या Edge चाहिए। आप लिखकर या नमूने से भी आज़मा सकते हैं।",
            urgency: { high: "तुरंत", medium: "मध्यम", low: "सामान्य" },
            sample: "सड़क पर बड़ा गड्ढा है, बाजार के मंदिर के पास। एक्सीडेंट हो रहे हैं।" },
    },
    en: {
      greet: "Press the button and tell me the problem.",
      notClear: "I could not hear you clearly. Please say it again, closer to the phone.",
      askLandmark: "Which town or landmark are you near?",
      readback: (i) => `${i.summary_en}. Sending to the ${i.department}. Is that correct?`,
      whatChange: "What should I change? Please tell me again.",
      yesNoRepeat: "Please say yes or no.",
      cancelled: "Okay, I did not file the complaint. You can try again.",
      done: (id) => `Your complaint ID is ${spell(id)}. Please keep it safe.`,
      askId: "Please say your complaint ID.",
      noId: "I could not find that complaint.",
      error: "Something went wrong. Please try again.",
      noteLabel: (n) => `Officer's note: ${n}.`,
      locOk: (d) => `📍 Location found (±${d})`,
      locCoarse: (d) => `📍 Only an approximate location was found (±${d}), so it is not exact. Please say your area or a landmark.`,
      locTrying: "📍 Finding your location…",
      locBlocked: "📍 Location is blocked. Allow it in the browser, or say a landmark.",
      locNone: "📍 Location not found. Please say a landmark.",
      statusMsg: (c) => ({
        "New": `Complaint ${spell(c.id)} is registered and sent to the ${c.department}.`,
        "In progress": `Work is in progress on complaint ${spell(c.id)}.`,
        "Resolved": `Your complaint ${spell(c.id)} (${c.summary_en}) has been fixed.`,
      }[c.status]),
      ui: { ready: "Ready", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking…",
            hint: "Press the button and speak your problem.", type: "Or type here", send: "Send",
            yes: "Yes", no: "No", check: "Check my complaint", samples: "Try a sample:",
            noVoice: "Voice input needs Chrome or Edge. You can type or try a sample instead.",
            urgency: { high: "High", medium: "Medium", low: "Low" },
            sample: "There is a huge pothole near the main market temple. It's causing accidents." },
    },
  };

  const lang = () => ($("lang").value in LANGS ? $("lang").value : "hi");
  const tr = (key, ...args) => {
    const v = T[lang()][key];
    return typeof v === "function" ? v(...args) : v;
  };
  const ui = (key) => T[lang()].ui[key];

  function applyLabels() {
    $("hint").textContent = ui("hint");
    $("typed").placeholder = ui("type");
    $("send").textContent = ui("send");
    $("yes").textContent = ui("yes");
    $("no").textContent = ui("no");
    $("check").textContent = ui("check");
    $("samples-label").textContent = ui("samples");
    showLoc();
    if (!busy) setState("ready");
  }

  function setState(kind) {
    $("state").textContent = ui(kind);
    $("mic").classList.toggle("listening", kind === "listening");
  }

  function addBubble(text) {
    const div = document.createElement("div");
    div.className = "bubble";
    const span = document.createElement("span");
    span.textContent = text;
    const replay = document.createElement("button");
    replay.textContent = "🔊";
    replay.title = "Play again";
    replay.addEventListener("click", () => speak(text));
    div.append(span, replay);
    $("chat").prepend(div);
  }

  // ---- Speech out ----
  function speak(text) {
    return new Promise((resolve) => {
      if (!("speechSynthesis" in window)) return resolve();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LANGS[lang()].tts;
      u.rate = 0.9;
      const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").startsWith(u.lang.slice(0, 2)));
      if (voice) u.voice = voice;
      u.onend = resolve;
      u.onerror = resolve;
      setState("speaking");
      speechSynthesis.speak(u);
      setTimeout(resolve, 15000); // never hang the flow
    });
  }

  function say(text) {
    addBubble(text);
    return speak(text);
  }

  // ---- Speech in ----
  function abortListen() {
    if (activeRec) {
      try { activeRec.abort(); } catch (e) { /* already stopped */ }
      activeRec = null;
    }
  }

  function listen() {
    return new Promise((resolve) => {
      if (!SR) return; // no voice support: the typed box and buttons drive the flow
      const rec = new SR();
      activeRec = rec;
      rec.lang = LANGS[lang()].rec;
      rec.interimResults = true;
      rec.continuous = false;
      let finalText = "";
      let confidence = 0;
      let done = false;
      const finish = (r) => {
        if (done) return;
        done = true;
        try { rec.stop(); } catch (e) { /* ignore */ }
        resolve(r);
      };
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) { finalText += res[0].transcript; confidence = res[0].confidence; }
          else interim += res[0].transcript;
        }
        $("live").textContent = finalText + interim;
      };
      rec.onerror = (e) => finish({ text: finalText.trim(), error: e.error });
      rec.onend = () => finish({ text: finalText.trim(), confidence });
      setTimeout(() => { if (!finalText) finish({ text: "", error: "silence" }); }, 9000);
      try { rec.start(); } catch (e) { finish({ text: "", error: "start-failed" }); }
    });
  }

  // Wait for either the spoken answer, the typed box, or the Yes/No buttons.
  function waitForInput(yesno) {
    return new Promise((resolve) => {
      pending = { resolve };
      $("yn").hidden = !yesno;
      setState("listening");
      listen().then((r) => {
        if (pending && pending.resolve === resolve) { pending = null; resolve(r); }
      });
    });
  }

  function submitUI(text) {
    if (!pending) return;
    const p = pending;
    pending = null;
    abortListen();
    p.resolve({ text });
  }

  // ---- Helpers ----
  const YES = ["yes", "yeah", "yep", "correct", "right", "ok", "okay", "sure", "haan", "han", "ha", "haa",
               "ji", "theek", "thik", "sahi", "हाँ", "हां", "जी", "ठीक", "सही", "बिल्कुल"];
  const NO = ["no", "nope", "wrong", "nahi", "nahin", "na", "galat", "नहीं", "नही", "ना", "गलत"];

  function yesNo(text) {
    const words = (text || "").toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    if (words.some((w) => NO.includes(w))) return "no";
    if (words.some((w) => YES.includes(w))) return "yes";
    return "unknown";
  }

  function parseId(text) {
    const ascii = (text || "").replace(/[०-९]/g, (d) => "०१२३४५६७८९".indexOf(d)).replace(/\s+/g, "");
    const m = ascii.match(/\d{3,5}/);
    return m ? Number(m[0]) : null;
  }

  const goodCoords = () => coords && accuracy != null && accuracy <= GOOD_ACCURACY;

  function fmtDist(m) {
    const km = lang() === "hi" ? "किमी" : "km";
    const mt = lang() === "hi" ? "मीटर" : "m";
    return m >= 1000 ? `${Math.round(m / 1000)} ${km}` : `${Math.round(m)} ${mt}`;
  }

  function showLoc(state) {
    if (state) locState = state;
    const text = {
      ok: () => tr("locOk", fmtDist(accuracy || 0)),
      coarse: () => tr("locCoarse", fmtDist(accuracy || 0)),
      trying: () => tr("locTrying"),
      denied: () => tr("locBlocked"),
      none: () => tr("locNone"),
    }[locState];
    $("loc").textContent = text ? text() : "";
  }

  // Ask the phone or browser for the real location. Retried for every report.
  function getCoords() {
    if (!navigator.geolocation) { showLoc("none"); return Promise.resolve(coords); }
    showLoc("trying");
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          coords = { lat: p.coords.latitude, lng: p.coords.longitude };
          accuracy = p.coords.accuracy;
          showLoc(accuracy <= GOOD_ACCURACY ? "ok" : "coarse");
          resolve(coords);
        },
        (err) => { showLoc(err && err.code === 1 ? "denied" : coords ? (goodCoords() ? "ok" : "coarse") : "none"); resolve(coords); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  async function classify(text) {
    try {
      const res = await fetch("/api/classify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang: lang() }),
      });
      if (!res.ok) throw new Error("classify failed");
      return await res.json();
    } catch (e) {
      return { category: "other", department: "General Help Desk", department_hi: "सामान्य सहायता केंद्र",
               summary_en: "Civic problem", summary_local: "नागरिक समस्या", urgency: "low",
               landmark: "", confidence: 0.3 };
    }
  }

  function showCard(info, id) {
    $("card").hidden = false;
    $("cat-icon").textContent = ICONS[info.category] || ICONS.other;
    const badge = $("urgency");
    badge.textContent = ui("urgency")[info.urgency];
    badge.className = "badge " + info.urgency;
    $("summary").textContent = lang() === "hi" ? info.summary_local : info.summary_en;
    $("dept").textContent = lang() === "hi" ? info.department_hi : info.department;
    $("cloc").textContent = goodCoords() ? tr("locOk", fmtDist(accuracy))
      : info.landmark ? `📍 ${info.landmark}`
      : locState === "coarse" ? tr("locCoarse", fmtDist(accuracy || 0)) : tr("locNone");
    $("cid").hidden = !id;
    if (id) $("cid").textContent = spell(id);
  }

  // ---- The reporting flow ----
  async function processText(initial) {
    let text = initial;
    setState("thinking");
    let info = await classify(text);
    showCard(info);

    // Ask up to two short questions if the problem or place is unclear.
    let questions = 0;
    while (questions < 2 && (info.confidence < 0.5 || (!info.landmark && !goodCoords()))) {
      questions++;
      await say(info.confidence < 0.5 ? tr("notClear") : tr("askLandmark"));
      const r = await waitForInput(false);
      if (!r.text) break;
      text += ". " + r.text;
      $("live").textContent = text;
      info = await classify(text);
      showCard(info);
    }

    // Read the summary back and wait for yes or no.
    let attempts = 0;
    for (;;) {
      await say(tr("readback", info));
      const r = await waitForInput(true);
      const answer = yesNo(r.text);
      if (answer === "yes") break;
      attempts++;
      if (attempts >= 4) { await say(tr("cancelled")); return; }
      if (answer === "no") {
        await say(tr("whatChange"));
        const fix = await waitForInput(false);
        if (fix.text) { text = fix.text; $("live").textContent = text; info = await classify(text); showCard(info); }
      } else {
        await say(tr("yesNoRepeat"));
      }
    }
    $("yn").hidden = true;

    const res = await fetch("/api/complaints", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text, lang: lang(), category: info.category, urgency: info.urgency, landmark: info.landmark,
        summary_en: info.summary_en, summary_local: info.summary_local, confidence: info.confidence,
        lat: coords ? coords.lat : null, lng: coords ? coords.lng : null,
        accuracy: coords ? accuracy : null,
      }),
    });
    if (!res.ok) throw new Error("could not save complaint");
    const { id } = await res.json();
    localStorage.setItem("lastComplaint", String(id));
    showCard(info, id);
    await say(tr("done", id));
  }

  async function startReport(sampleText) {
    if (busy) return;
    busy = true;
    $("card").hidden = true;
    $("live").textContent = "";
    try {
      await getCoords();
      let text = sampleText;
      if (!text) {
        await say(tr("greet"));
        let r = await waitForInput(false);
        if (!r.text) { await say(tr("notClear")); r = await waitForInput(false); }
        text = (r.text || "").trim();
      }
      if (text) { $("live").textContent = text; await processText(text); }
    } catch (e) {
      console.error(e);
      addBubble(tr("error"));
    } finally {
      busy = false;
      pending = null;
      abortListen();
      $("yn").hidden = true;
      setState("ready");
    }
  }

  async function checkStatus() {
    if (busy) return;
    busy = true;
    try {
      let id = Number(localStorage.getItem("lastComplaint")) || null;
      if (!id) {
        await say(tr("askId"));
        const r = await waitForInput(false);
        id = parseId(r.text);
      }
      const res = id ? await fetch(`/api/complaints/${id}`) : null;
      if (!res || !res.ok) { await say(tr("noId")); return; }
      const c = await res.json();
      let msg = tr("statusMsg", c);
      if (c.note) msg += " " + tr("noteLabel", c.note);
      await say(msg);
    } catch (e) {
      console.error(e);
      addBubble(tr("error"));
    } finally {
      busy = false;
      pending = null;
      abortListen();
      setState("ready");
    }
  }

  // ---- Wire up the page ----
  $("mic").addEventListener("click", () => startReport());
  $("check").addEventListener("click", checkStatus);
  $("yes").addEventListener("click", () => submitUI("yes"));
  $("no").addEventListener("click", () => submitUI("no"));
  $("send").addEventListener("click", () => {
    const v = $("typed").value.trim();
    if (!v) return;
    $("typed").value = "";
    if (pending) submitUI(v); else startReport(v);
  });
  $("typed").addEventListener("keydown", (e) => { if (e.key === "Enter") $("send").click(); });
  document.querySelectorAll("[data-sample]").forEach((b) =>
    b.addEventListener("click", () => {
      $("lang").value = b.dataset.sample;
      applyLabels();
      startReport(T[b.dataset.sample].ui.sample);
    }));
  $("lang").addEventListener("change", applyLabels);

  if (!SR) { $("banner").hidden = false; }
  applyLabels();
  getCoords(); // asks for location permission early, so it is ready when the user speaks
  if (!SR) $("banner").textContent = ui("noVoice");
  $("lang").addEventListener("change", () => { if (!SR) $("banner").textContent = ui("noVoice"); });
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
})();
