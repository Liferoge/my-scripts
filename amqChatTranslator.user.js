// ==UserScript==
// @name         AMQ Chat Translator
// @namespace    amq-chat-translator
// @version      1.5
// @description  Toque numa mensagem do chat do AMQ para traduzir (só você vê)
// @match        https://*.animemusicquiz.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      translate.googleapis.com
// ==/UserScript==

/*
Toque numa mensagem para traduzir; a tradução aparece como mensagem do sistema.

COMANDOS (digite no chat do jogo; os outros também veem o comando)
/translate          liga/desliga
/translate test    testa o tradutor sozinho (ou: /translate test bonjour a tous)
/translate romaji arigatou gozaimasu    força a leitura como japonês
/translate en       muda o idioma de destino (pt, en, es, ja...)
*/

"use strict";
if (document.querySelector("#loginPage") || typeof Listener === "undefined") return;

let enabled = GM_getValue("enabled", true);
let target = GM_getValue("target", "pt");
const cache = new Map();
const pending = new WeakSet();

const loadInterval = setInterval(() => {
    if (document.querySelector("#loadingScreen.hidden")) {
        clearInterval(loadInterval);
        setup();
    }
}, 500);

function setup() {
    new Listener("game chat update", (data) => {
        for (const message of data.messages) handle(message.sender, message.message);
    }).bindListener();
    new Listener("Game Chat Message", (data) => {
        handle(data.sender, data.message);
    }).bindListener();
    document.addEventListener("click", onClick, true);
}

// as mensagens do chat só são lidas para achar os seus comandos
function handle(sender, raw) {
    if (sender === selfName) command(decode(raw).trim());
}

function onClick(event) {
    if (!enabled) return;
    // nomes, links e emotes continuam com a função normal
    if (event.target.closest(".gcUserName, a, img, button")) return;
    const item = event.target.closest("#gcMessageContainer li");
    if (!item || !item.querySelector(".gcUserName")) return;

    const text = messageText(item);
    if (!/\p{L}/u.test(text)) return;

    // evita pedidos repetidos se a mensagem for tocada várias vezes seguidas
    if (pending.has(item)) return;
    pending.add(item);

    const sender = item.querySelector(".gcUserName").textContent.trim();
    const kana = looksJapanese(text) ? toKana(text) : null;
    const request = kana ? translate(kana, target, "ja") : translate(text, target);
    request.then(({ translation, source }) => {
        show(`🌐 ${sender} (${kana ? "romaji" : source})`, translation);
    }).catch((error) => {
        show("🌐 Não consegui traduzir", error.message);
    }).finally(() => pending.delete(item));
}

function messageText(item) {
    const element = item.querySelector(".gcMessage") || item;
    const copy = element.cloneNode(true);
    copy.querySelectorAll(".gcUserName, .chatBadges, .gcTimestamp").forEach((e) => e.remove());
    return copy.textContent.replace(/https?:\/\/\S+/g, "").replace(/^[\s:]+/, "").trim();
}

function command(text) {
    const romaji = /^\/translate\s+romaji\s+(.+)$/i.exec(text);
    if (romaji) {
        const kana = toKana(romaji[1]);
        if (!kana) {
            show("🌐 Romaji", "isso não parece romaji");
            return;
        }
        translate(kana, target, "ja").then(({ translation }) => {
            show(`🌐 Romaji (${kana})`, translation);
        }).catch((error) => show("🌐 Não consegui traduzir", error.message));
        return;
    }
    const test = /^\/translate\s+test(?:\s+(.+))?$/i.exec(text);
    if (test) {
        const sample = test[1] || "Good luck everyone, have fun!";
        show("🌐 Teste", `traduzindo: ${sample}`);
        translate(sample, target).then(({ translation, source, method }) => {
            show(`🌐 Teste OK (${source}, via ${method})`, translation);
        }).catch((error) => show("🌐 Teste falhou", error.message));
        return;
    }
    const match = /^\/translate(?:\s+([a-z]{2,3}(?:-[a-z]{2})?))?$/i.exec(text);
    if (!match) return;
    if (match[1]) {
        target = match[1];
        enabled = true;
        GM_setValue("target", target);
    }
    else {
        enabled = !enabled;
    }
    GM_setValue("enabled", enabled);
    show("🌐 Tradutor", enabled ? `ligado, traduzindo para "${target}"` : "desligado");
}

function translate(text, lang, from = "auto") {
    const key = `${from}|${lang}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(text)}`;
    // tenta pelo gerenciador de scripts e, se falhar, direto pelo navegador
    const promise = viaManager(url).then((body) => parse(body, "GM")).catch((first) => {
        return viaFetch(url).then((body) => parse(body, "fetch")).catch((second) => {
            throw new Error(`GM: ${first.message} | fetch: ${second.message}`);
        });
    });
    promise.catch(() => cache.delete(key));
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    cache.set(key, promise);
    return promise;
}

// palavras que indicam japonês; sem isso, frases em português como "boa noite" confundiriam
const japaneseWords = new Set(("desu da ne yo wa ga wo suki daisuki arigatou arigato ohayou ohayo konnichiwa konbanwa " +
    "oyasumi sugoi kawaii nani naze watashi boku anata kimi kore sore yoroshiku ganbatte ganbare otsukare " +
    "gomen gomenasai sumimasen tanoshii muzukashii hajimemashite daijoubu uta kyoku").split(" "));

function looksJapanese(text) {
    const words = text.toLowerCase().match(/[a-z]+/g) || [];
    return words.some((word) => japaneseWords.has(word) || /(desu|masu|mashita|masen)$/.test(word));
}

const kanaTable = {};
(function buildKanaTable() {
    const add = (romaji, kana) => romaji.split(" ").forEach((r, i) => kanaTable[r] = Array.from(kana)[i]);
    add("a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no", "あいうえおかきくけこさしすせそたちつてとなにぬねの");
    add("ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo", "はひふへほまみむめもやゆよらりるれろわを");
    add("ga gi gu ge go za ji zu ze zo da de do ba bi bu be bo pa pi pu pe po", "がぎぐげござじずぜぞだでどばびぶべぼぱぴぷぺぽ");
    add("si ti tu hu zi", "しちつふじ");
    for (const [start, kana] of Object.entries({ ky: "き", gy: "ぎ", ny: "に", hy: "ひ", by: "び", py: "ぴ", my: "み", ry: "り", sh: "し", ch: "ち", j: "じ" })) {
        for (const [vowel, small] of [["a", "ゃ"], ["u", "ゅ"], ["o", "ょ"]]) kanaTable[start + vowel] = kana + small;
    }
})();

// devolve null se alguma palavra não puder ser lida como japonês
function toKana(text) {
    const particles = { wa: "は", wo: "を", e: "へ" };
    const parts = text.toLowerCase().match(/[a-z]+|[^a-z\s]+/g) || [];
    let result = "";
    for (const word of parts) {
        if (!/^[a-z]/.test(word)) {
            result += word;
            continue;
        }
        if (particles[word]) {
            result += particles[word];
            continue;
        }
        // cumprimentos que terminam com a partícula "wa"
        let rest = word.replace(/^(konnichi|konban)wa$/, "$1ha");
        while (rest) {
            if (rest.length > 1 && rest[0] === rest[1] && !"aiueon".includes(rest[0])) {
                result += "っ";
                rest = rest.slice(1);
                continue;
            }
            const size = [3, 2, 1].find((n) => rest.length >= n && kanaTable[rest.slice(0, n)]);
            if (size) {
                result += kanaTable[rest.slice(0, size)];
                rest = rest.slice(size);
            }
            else if (rest[0] === "n") {
                result += "ん";
                rest = rest.slice(1);
            }
            else {
                return null;
            }
        }
    }
    return result || null;
}

function viaManager(url) {
    return new Promise((resolve, reject) => {
        if (typeof GM_xmlhttpRequest !== "function") {
            reject(new Error("GM_xmlhttpRequest não existe"));
            return;
        }
        // alguns gerenciadores de celular nunca respondem, então há um limite próprio
        const timer = setTimeout(() => reject(new Error("sem resposta")), 9000);
        const done = (callback, value) => {
            clearTimeout(timer);
            callback(value);
        };
        GM_xmlhttpRequest({
            method: "GET",
            url,
            timeout: 8000,
            onload: (response) => {
                if (response.status === 200) done(resolve, response.responseText);
                else done(reject, new Error(`HTTP ${response.status}`));
            },
            onerror: (response) => done(reject, new Error(`erro de rede ${response?.status || ""}`)),
            ontimeout: () => done(reject, new Error("tempo esgotado"))
        });
    });
}

async function viaFetch(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
}

function parse(body, method) {
    const json = JSON.parse(body);
    return { translation: json[0].map((part) => part[0]).join(""), source: json[2] || "?", method };
}

function decode(text) {
    return new DOMParser().parseFromString(text, "text/html").documentElement.textContent;
}

// o chat interpreta HTML, então o texto precisa ser escapado
function escapeText(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function show(title, message) {
    setTimeout(() => {
        if (gameChat.open) gameChat.systemMessage(escapeText(title), escapeText(message));
    }, 0);
}
