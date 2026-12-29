// ==UserScript==
// @name         AMQ Chat Translator
// @namespace    amq-chat-translator
// @version      1.5
// @author       O lendário Cláudio
// @description  Toque numa mensagem do chat do AMQ para traduzir; /en texto envia traduzido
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
/translate en       muda o idioma de destino (pt, en, es, ja...)

ENVIAR TRADUZIDO (os outros só veem a tradução)
/en olá a todos     envia "hello everyone"
Também: /fr /es /sp /pt /de /it /ja /jp /ko /kr /zh /cn /ru
Funciona no chat geral e no de time, mesmo com a tradução por toque desligada.
*/

"use strict";
if (document.querySelector("#loginPage") || typeof Listener === "undefined") return;

let enabled = GM_getValue("enabled", true);
let target = GM_getValue("target", "pt");
const cache = new Map();

// comando -> código do idioma; para adicionar outro, inclua uma linha aqui
const SEND_LANGS = {
    en: "en", fr: "fr", es: "es", sp: "es", pt: "pt", de: "de", it: "it",
    ja: "ja", jp: "ja", ko: "ko", kr: "ko", zh: "zh-CN", cn: "zh-CN", ru: "ru"
};
const MAX_LENGTH = 150; // limite de caracteres de uma mensagem do chat
let sendQueue = Promise.resolve();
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
    hookSend();
}

// intercepta o envio do chat: "/en texto" é traduzido antes de sair
function hookSend() {
    const original = socket.sendCommand;
    socket.sendCommand = function (...args) {
        const payload = args[0];
        if (payload?.type === "lobby" && payload.command === "game chat message") {
            const match = /^\s*\/([a-z]{2})\s+([\s\S]*\S)\s*$/i.exec(payload.data?.msg || "");
            const lang = match && SEND_LANGS[match[1].toLowerCase()];
            if (lang) {
                sendTranslated(match[2], lang, payload, (p) => original.call(this, p));
                return;
            }
        }
        return original.apply(this, args);
    };
}

function sendTranslated(text, lang, payload, send) {
    const request = translate(text, lang);
    // a fila mantém a ordem quando várias mensagens são enviadas seguidas
    sendQueue = sendQueue.then(() => request).then(async ({ translation }) => {
        const parts = splitMessage(translation);
        for (let i = 0; i < parts.length; i++) {
            if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
            send({ ...payload, data: { ...payload.data, msg: parts[i] } });
        }
    }).catch((error) => {
        show("🌐 Mensagem não enviada", `${text} (${error.message})`);
    });
}

function splitMessage(text) {
    const parts = [];
    let rest = text.trim();
    while (rest.length > MAX_LENGTH) {
        let cut = rest.lastIndexOf(" ", MAX_LENGTH);
        if (cut <= 0) cut = MAX_LENGTH;
        parts.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
    return parts;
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
    translate(text, target).then(({ translation, source }) => {
        show(`🌐 ${sender} (${source})`, translation);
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

function translate(text, lang) {
    const key = `${lang}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(text)}`;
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
