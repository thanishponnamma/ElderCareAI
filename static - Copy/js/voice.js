const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis;

// Short language code for each choice in the list
const LANG_CODES = {
    "en-IN": "en",
    "kn-IN": "kn",
    "hi-IN": "hi",
    "ta-IN": "ta",
    "te-IN": "te",
    "ml-IN": "ml",
    "mr-IN": "mr",
    "bn-IN": "bn",
    "gu-IN": "gu",
    "pa-Guru-IN": "pa",
    "ur-IN": "ur"
};

// Language names used in messages
const LANG_NAMES = {
    en: "English",
    kn: "Kannada",
    hi: "Hindi",
    ta: "Tamil",
    te: "Telugu",
    ml: "Malayalam",
    mr: "Marathi",
    bn: "Bengali",
    gu: "Gujarati",
    pa: "Punjabi",
    ur: "Urdu",
    or: "Odia"
};

// Each writing script and the language it belongs to
const SCRIPTS = [
    { key: "kn", re: /[\u0C80-\u0CFF]/g },
    { key: "te", re: /[\u0C00-\u0C7F]/g },
    { key: "ta", re: /[\u0B80-\u0BFF]/g },
    { key: "ml", re: /[\u0D00-\u0D7F]/g },
    { key: "dev", re: /[\u0900-\u097F]/g },
    { key: "bn", re: /[\u0980-\u09FF]/g },
    { key: "gu", re: /[\u0A80-\u0AFF]/g },
    { key: "pa", re: /[\u0A00-\u0A7F]/g },
    { key: "or", re: /[\u0B00-\u0B7F]/g },
    { key: "ur", re: /[\u0600-\u06FF]/g }
];

// After this many milliseconds of silence, the page sends the words
const SILENCE_MS = 2000;

// The microphone stops by itself after this long, whatever happens
const MAX_LISTEN_MS = 20000;

// Name used to save the conversation inside the browser
const HISTORY_KEY = "eldercare_voice_history";

// The most messages kept on the page
const MAX_SAVED = 60;

// How many earlier messages are sent to the AI
const SEND_HISTORY = 10;

const langSelect = document.getElementById("langSelect");
const startBtn = document.getElementById("startBtn");
const sendBtn = document.getElementById("sendBtn");
const stopBtn = document.getElementById("stopBtn");
const againBtn = document.getElementById("againBtn");
const hearBtn = document.getElementById("hearBtn");
const clearBtn = document.getElementById("clearBtn");
const statusBox = document.getElementById("status");
const youSaid = document.getElementById("youSaid");
const logBox = document.getElementById("log");
const micIcon = document.getElementById("micIcon");

let recognition = null;
let state = "idle";          // idle, listening, thinking, speaking
let userStopped = false;
let errorHappened = false;
let finalText = "";
let lastHeard = "";          // everything heard so far, finished or not
let silenceTimer = null;
let maxTimer = null;
let abortController = null;
let lastReply = "";
let voices = [];
let speakToken = 0;
let history = [];            // the conversation: { role: "user" or "bot", text: "..." }

// ---------- Saving and showing the conversation ----------

function loadHistory() {
    try {
        const saved = localStorage.getItem(HISTORY_KEY);
        if (saved) {
            history = JSON.parse(saved);
        }
    } catch (error) {
        history = [];
    }

    if (!Array.isArray(history)) {
        history = [];
    }

    // Keep only well-formed messages
    history = history.filter(function (item) {
        return item && (item.role === "user" || item.role === "bot") &&
            typeof item.text === "string" && item.text !== "";
    });

    // Remember the last answer, so Hear Answer Again works after a refresh
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === "bot") {
            lastReply = history[i].text;
            break;
        }
    }
}

function saveHistory() {
    if (history.length > MAX_SAVED) {
        history = history.slice(history.length - MAX_SAVED);
    }
    try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch (error) {
        // The conversation still works, it is just not saved
    }
}

function renderLog() {

    logBox.textContent = "";

    if (history.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "Your conversation will appear here. Press Start and say something.";
        logBox.appendChild(empty);
        return;
    }

    for (const item of history) {

        const row = document.createElement("div");
        row.className = item.role === "user" ? "msg me" : "msg bot";

        const who = document.createElement("div");
        who.className = "who";
        who.textContent = item.role === "user" ? "You" : "ElderCareAI";

        const body = document.createElement("div");
        body.className = "body";
        body.textContent = item.text;

        row.appendChild(who);
        row.appendChild(body);
        logBox.appendChild(row);
    }

    logBox.scrollTop = logBox.scrollHeight;
}

// Adds a message that is not saved, such as an error
function showProblem(text) {
    const row = document.createElement("div");
    row.className = "msg error";

    const who = document.createElement("div");
    who.className = "who";
    who.textContent = "Problem";

    const body = document.createElement("div");
    body.className = "body";
    body.textContent = text;

    row.appendChild(who);
    row.appendChild(body);
    logBox.appendChild(row);
    logBox.scrollTop = logBox.scrollHeight;
}

// ---------- Screen helpers ----------

function setStatus(text, type) {
    statusBox.textContent = text;
    statusBox.className = type;
}

function setState(newState) {
    state = newState;

    startBtn.disabled = !SpeechRecognitionAPI || state === "listening" || state === "thinking";
    againBtn.disabled = !SpeechRecognitionAPI || state === "listening" || state === "thinking";
    sendBtn.disabled = state !== "listening";
    stopBtn.disabled = state === "idle";
    hearBtn.disabled = lastReply === "" || state !== "idle";
    clearBtn.disabled = state === "listening" || state === "thinking";

    if (state === "listening") {
        micIcon.className = "listening";
    } else {
        micIcon.className = "";
    }
}

function currentCode() {
    return LANG_CODES[langSelect.value] || "en";
}

function clearTimers() {
    if (silenceTimer) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
    }
    if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
    }
}

// ---------- Voices ----------

function langMatches(voice, code) {
    const lang = voice.lang.replace("_", "-").toLowerCase();
    return lang === code || lang.startsWith(code + "-");
}

function voiceFor(code) {
    if (code === "en") {
        return voices.find(function (v) {
            return v.lang.replace("_", "-").toLowerCase() === "en-in";
        }) || voices.find(function (v) {
            return langMatches(v, "en");
        }) || null;
    }
    return voices.find(function (v) {
        return langMatches(v, code);
    }) || null;
}

function loadVoices() {
    if (synth) {
        voices = synth.getVoices();
    }
    updateSupportLine();
}

function updateSupportLine() {

    const line = document.getElementById("supportLine");

    if (!SpeechRecognitionAPI) {
        line.className = "support bad";
        line.textContent =
            "❌ This browser cannot listen to your voice. Please open this page in Microsoft Edge or Google Chrome.";
        return;
    }

    const code = currentCode();
    const name = LANG_NAMES[code];

    let text = "✔ Voice input is supported in this browser.";
    let type = "ok";

    if (!synth) {
        text += " ❌ Reading answers aloud is not supported here.";
        type = "warn";
    } else if (voices.length === 0) {
        text += " Checking the available voices...";
        type = "warn";
    } else if (voiceFor(code)) {
        text += " ✔ A " + name + " voice was found, so answers can be read aloud.";
    } else {
        text += " ⚠ No " + name + " voice was found on this computer. " +
            name + " answers will be shown as text only. " +
            "Try Microsoft Edge, or add a voice in Windows Settings.";
        type = "warn";
    }

    line.className = "support " + type;
    line.textContent = text;
}

// ---------- Finding the language of an answer ----------

function detectLanguage(text) {

    let bestKey = "";
    let bestCount = 0;

    for (const script of SCRIPTS) {
        const found = text.match(script.re);
        const count = found ? found.length : 0;
        if (count > bestCount) {
            bestCount = count;
            bestKey = script.key;
        }
    }

    if (bestCount === 0) {
        return "en";
    }

    // Hindi and Marathi use the same letters, so use the chosen language
    if (bestKey === "dev") {
        return currentCode() === "mr" ? "mr" : "hi";
    }

    return bestKey;
}

// ---------- Speaking the answer ----------

function splitText(text) {
    const parts = text.match(/[^.!?।۔]+[.!?।۔]*/g) || [text];
    const chunks = [];
    let current = "";
    for (const part of parts) {
        if ((current + part).length > 180 && current) {
            chunks.push(current.trim());
            current = part;
        } else {
            current += part;
        }
    }
    if (current.trim()) {
        chunks.push(current.trim());
    }
    return chunks;
}

function speak(text) {

    const clean = text.replace(/[*#_`~>|]/g, " ").replace(/\s+/g, " ").trim();

    if (clean === "") {
        setState("idle");
        return;
    }

    if (!synth) {
        setStatus("This browser cannot read answers aloud. The answer is shown above.", "warn");
        setState("idle");
        return;
    }

    const code = detectLanguage(clean);
    const voice = voiceFor(code);

    if (code !== "en" && !voice) {
        setStatus(
            "The answer is in " + LANG_NAMES[code] + ", but this computer has no " +
            LANG_NAMES[code] + " voice, so I cannot read it aloud. Please read it above.",
            "warn"
        );
        setState("idle");
        return;
    }

    const chunks = splitText(clean);
    const myToken = ++speakToken;
    let index = 0;

    synth.cancel();
    setState("speaking");
    setStatus("🔊 Speaking... Press Stop to stop.", "info");

    function next() {

        if (myToken !== speakToken) {
            return;
        }

        if (index >= chunks.length) {
            setState("idle");
            setStatus("Done. Press Speak Again to continue the conversation.", "ok");
            return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[index]);
        index++;

        utterance.lang = voice ? voice.lang : "en-IN";
        if (voice) {
            utterance.voice = voice;
        }
        utterance.rate = 0.9;

        utterance.onend = next;

        utterance.onerror = function (event) {
            if (myToken !== speakToken) {
                return;
            }
            if (event.error === "interrupted" || event.error === "canceled") {
                return;
            }
            setStatus("Could not read the answer aloud. Please read it above.", "warn");
            setState("idle");
        };

        synth.speak(utterance);
    }

    next();
}

// ---------- Sending the question to the chatbot ----------

async function sendToChat(text) {

    // The AI remembers the earlier messages, not the new one
    const earlier = history.slice(-SEND_HISTORY);

    // Show the new message in the conversation at once
    history.push({ role: "user", text: text });
    saveHistory();
    renderLog();
    youSaid.textContent = "";

    setState("thinking");
    setStatus("ElderCareAI is thinking...", "info");

    const slowTimer = setTimeout(function () {
        setStatus("The AI is a little busy. Still trying, please wait...", "info");
    }, 6000);

    const controller = new AbortController();
    abortController = controller;

    // If the question fails, remove it so the user can ask it again
    function undoQuestion() {
        if (history.length > 0 && history[history.length - 1].role === "user") {
            history.pop();
            saveHistory();
        }
        renderLog();
    }

    try {

        const response = await fetch("/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ message: text, history: earlier }),
            signal: controller.signal
        });

        const data = await response.json();

        clearTimeout(slowTimer);

        if (controller.signal.aborted) {
            undoQuestion();
            return;
        }

        abortController = null;

        if (!data.reply) {
            throw new Error("Empty reply");
        }

        if (data.error) {
            undoQuestion();
            showProblem(data.reply + " (Your words were: " + text + ")");
            setStatus("The AI could not answer now. Please press Speak Again and try once more.", "bad");
            setState("idle");
            return;
        }

        history.push({ role: "bot", text: data.reply });
        saveHistory();
        renderLog();

        lastReply = data.reply;
        speak(data.reply);

    } catch (error) {

        clearTimeout(slowTimer);

        if (error.name === "AbortError") {
            undoQuestion();
            return;
        }

        abortController = null;
        undoQuestion();
        showProblem("Could not get an answer. Please check that the website is running. (Your words were: " + text + ")");
        setStatus("Could not get an answer. Please check that the website is running and try again.", "bad");
        setState("idle");
    }
}

// ---------- Listening ----------

function cancelSpeechAndRequest() {
    speakToken++;
    if (synth) {
        synth.cancel();
    }
    if (abortController) {
        abortController.abort();
        abortController = null;
    }
}

// Tells the microphone to finish. The page then sends the words.
function finishListening() {
    clearTimers();
    if (recognition && state === "listening") {
        try {
            recognition.stop();
        } catch (error) {
            // Nothing to do
        }
    }
}

function startListening() {

    if (!SpeechRecognitionAPI) {
        return;
    }

    if (state === "listening" || state === "thinking") {
        return;
    }

    cancelSpeechAndRequest();
    clearTimers();

    finalText = "";
    lastHeard = "";
    userStopped = false;
    errorHappened = false;
    youSaid.textContent = "";

    const rec = new SpeechRecognitionAPI();
    recognition = rec;

    rec.lang = langSelect.value;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    rec.onstart = function () {
        if (rec !== recognition) {
            return;
        }
        setState("listening");
        setStatus("🎤 Listening... Speak, then stay quiet for 2 seconds.", "info");

        // Safety: never listen for more than 20 seconds
        maxTimer = setTimeout(finishListening, MAX_LISTEN_MS);
    };

    rec.onresult = function (event) {
        if (rec !== recognition) {
            return;
        }
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const piece = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
                finalText += piece;
            } else {
                interim += piece;
            }
        }

        // Remember everything heard, even if the browser
        // never marks the words as finished
        const heard = (finalText + interim).trim();
        if (heard !== "") {
            lastHeard = heard;
        }

        youSaid.textContent = finalText + interim;

        // Every time new words arrive, restart the silence timer.
        // When 2 seconds pass with no new words, finish listening.
        if (silenceTimer) {
            clearTimeout(silenceTimer);
        }
        silenceTimer = setTimeout(finishListening, SILENCE_MS);
    };

    rec.onerror = function (event) {

        if (rec !== recognition) {
            return;
        }

        if (event.error === "aborted") {
            return;
        }

        errorHappened = true;

        if (event.error === "no-speech") {
            setStatus("I did not hear anything. Please press Speak Again and talk clearly.", "warn");
        } else if (event.error === "not-allowed" || event.error === "service-not-allowed") {
            setStatus(
                "The microphone is blocked. Click the lock icon next to the address at the top, " +
                "allow Microphone, then press Ctrl + F5.",
                "bad"
            );
        } else if (event.error === "audio-capture") {
            setStatus("No microphone was found. Please connect a microphone.", "bad");
        } else if (event.error === "network") {
            setStatus("Voice listening needs internet. Please check your internet connection.", "bad");
        } else if (event.error === "language-not-supported") {
            setStatus(
                "This browser cannot listen in " + LANG_NAMES[currentCode()] +
                ". Please choose another language or try Google Chrome.",
                "bad"
            );
        } else {
            setStatus("Voice problem: " + event.error + ". Please try again.", "bad");
        }
    };

    rec.onend = function () {

        if (rec !== recognition) {
            return;
        }

        clearTimers();

        if (userStopped) {
            return;
        }

        // Use the finished words, or else everything that was heard
        const text = (finalText.trim() !== "" ? finalText : lastHeard).trim();

        // A voice error with no words at all stops here.
        // If some words were heard, they are still sent.
        if (errorHappened && text === "") {
            setState("idle");
            return;
        }

        if (text === "") {
            setStatus("I did not hear anything. Please press Speak Again and talk clearly.", "warn");
            setState("idle");
            return;
        }

        setStatus("I heard you. Sending your words...", "info");
        sendToChat(text);
    };

    try {
        rec.start();
    } catch (error) {
        setStatus("Could not start the microphone. Please try again.", "bad");
        setState("idle");
    }
}

// ---------- Send Now button ----------

function sendNow() {
    if (state !== "listening") {
        return;
    }

    if (lastHeard === "") {
        setStatus("I have not heard any words yet. Please speak first.", "warn");
        return;
    }

    setStatus("Sending your words...", "info");
    finishListening();
}

// ---------- Stop button ----------

function stopAll() {

    userStopped = true;
    clearTimers();

    if (recognition && state === "listening") {
        try {
            recognition.abort();
        } catch (error) {
            // Nothing to do
        }
    }

    cancelSpeechAndRequest();

    setState("idle");
    setStatus("Stopped. Press Start when you want to talk.", "info");
}

// ---------- Clear conversation button ----------

function clearConversation() {

    cancelSpeechAndRequest();

    history = [];
    lastReply = "";
    saveHistory();
    renderLog();
    youSaid.textContent = "";

    setState("idle");
    setStatus("Conversation cleared. Press Start to begin a new one.", "info");
}

// ---------- Buttons ----------

startBtn.addEventListener("click", startListening);
againBtn.addEventListener("click", startListening);
sendBtn.addEventListener("click", sendNow);
stopBtn.addEventListener("click", stopAll);
clearBtn.addEventListener("click", clearConversation);

hearBtn.addEventListener("click", function () {
    if (lastReply !== "") {
        speak(lastReply);
    }
});

// Update the top line when another language is chosen
langSelect.addEventListener("change", updateSupportLine);

// ---------- Start ----------

loadHistory();
renderLog();

if (synth) {
    loadVoices();
    synth.onvoiceschanged = loadVoices;
} else {
    updateSupportLine();
}

setState("idle");

// END OF FILE