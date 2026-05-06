import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

await loadEnvFile();

const preferredPort = Number(process.env.PORT || 4321);
const host = process.env.HOST || "0.0.0.0";
const model = process.env.OPENAI_MODEL || "gpt-5.4-mini";
const freeLimit = Number(process.env.FREE_DAILY_LIMIT || 3);
const maxTextLength = Number(process.env.MAX_TEXT_LENGTH || 1500);
const subscriptionPrice = process.env.SUBSCRIPTION_PRICE || "7,99 € / mois";
const stripeSecretKey = process.env.STRIPE_SECRET_KEY || "";
const stripePriceId = process.env.STRIPE_PRICE_ID || "";
const publicUrl = process.env.PUBLIC_URL || "";
const usageByClient = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

async function loadEnvFile() {
  try {
    const envText = await readFile(join(root, ".env"), "utf8");

    for (const rawLine of envText.split(/\r?\n/)) {
      const line = rawLine.trim();

      if (!line || line.startsWith("#") || !line.includes("=")) {
        continue;
      }

      const [key, ...valueParts] = line.split("=");
      const value = valueParts.join("=").trim().replace(/^["']|["']$/g, "");

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // .env is optional. Environment variables still work.
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function clientId(request) {
  return request.headers["x-forwarded-for"]?.split(",")[0]?.trim()
    || request.socket.remoteAddress
    || "local";
}

function usageFor(request) {
  const key = `${clientId(request)}:${todayKey()}`;

  if (!usageByClient.has(key)) {
    usageByClient.set(key, 0);
  }

  const used = usageByClient.get(key);

  return {
    key,
    used,
    remaining: Math.max(0, freeLimit - used)
  };
}

async function readRequestBody(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
}

function baseUrlForRequest(request) {
  if (publicUrl) {
    return publicUrl.replace(/\/+$/, "");
  }

  return `http://${request.headers.host}`;
}

async function stripeRequest(path, options = {}) {
  if (!stripeSecretKey) {
    return {
      ok: false,
      status: 500,
      json: async () => ({ error: { message: "STRIPE_SECRET_KEY manquante." } })
    };
  }

  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${stripeSecretKey}`,
      ...(options.headers || {})
    }
  });

  return response;
}

function buildPrompt(text, mode) {
  return [
    "Tu es EnBref, une app française pour la génération TikTok.",
    "Ton rôle : réécrire un texte compliqué en version ultra simple, sans inventer d'information.",
    "Ne recopie pas le texte source. Reformule avec des mots très simples et la phrase la plus courte possible.",
    "L'objectif est une traduction brutale du sens, souvent en 3 à 8 mots.",
    "Supprime les émotions, justifications et formules de politesse si elles ne changent pas l'action principale.",
    "Si le texte contient plusieurs informations utiles, garde-les toutes dans une seule phrase concise.",
    "Informations utiles : action demandée, date, heure, montant, document, rendez-vous, conséquence importante.",
    "Si le texte contient une décision claire, garde seulement cette décision. Exemple : 'je suis abasourdie... dans l'obligation de vous renvoyer' devient 'Vous êtes viré.'",
    "N'ajoute aucune introduction ou commentaire du type : 'ce texte parle de', 'on te demande', 'en gros', 'cela signifie'.",
    "La réponse doit être uniquement la version simplifiée du texte, comme si c'était le nouveau texte final.",
    "Respecte strictement le sens et l'action du texte source : annuler reste annuler, refuser reste refuser, accepter reste accepter, signer reste signer.",
    "Ne transforme jamais une annulation en signature, un refus en accord, ou une critique en conseil inverse.",
    "Garde les dates, montants, personnes, contraintes et actions importantes.",
    "Si le texte est ambigu, dis clairement ce qui semble demandé.",
    "Réponds uniquement en JSON valide avec ces clés : summary, actions, vibe, score.",
    "summary : uniquement le texte simplifié, en 1 phrase très courte. Pas de phrase méta.",
    "actions : tableau vide, sauf si une action est explicitement demandée.",
    "vibe : chaîne vide.",
    "score : nombre entre 0 et 100 indiquant la clarté obtenue.",
    `Mode choisi : ${mode}.`,
    "",
    "Texte à simplifier :",
    text
  ].join("\n");
}

function extractOutputText(data) {
  if (typeof data.output_text === "string") return data.output_text;

  const chunks = [];

  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) {
        chunks.push(content.text);
      }
    }
  }

  return chunks.join("\n").trim();
}

async function simplifyWithOpenAI(text, mode) {
  if (!process.env.OPENAI_API_KEY) {
    return {
      error: "OPENAI_API_KEY manquante. Le moteur local va prendre le relais."
    };
  }

  const apiResponse = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "authorization": `Bearer ${process.env.OPENAI_API_KEY}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model,
      input: buildPrompt(text, mode),
      reasoning: { effort: "low" },
      max_output_tokens: 500
    })
  });

  const data = await apiResponse.json();

  if (!apiResponse.ok) {
    return {
      error: data.error?.message || "Erreur API OpenAI."
    };
  }

  const raw = extractOutputText(data);
  const jsonText = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const parsed = JSON.parse(jsonText);

  return {
    summary: String(parsed.summary || "").trim(),
    actions: Array.isArray(parsed.actions) ? parsed.actions.map(String).slice(0, 3) : [],
    vibe: String(parsed.vibe || "").trim(),
    score: Number(parsed.score || 92)
  };
}

async function handleRequest(request, response) {
  const url = new URL(request.url || "/", `http://${request.headers.host}`);

  if (request.method === "GET" && url.pathname === "/api/status") {
    sendJson(response, 200, {
      aiEnabled: Boolean(process.env.OPENAI_API_KEY),
      paymentsEnabled: Boolean(stripeSecretKey && stripePriceId),
      model,
      freeLimit,
      maxTextLength,
      subscriptionPrice,
      remaining: usageFor(request).remaining
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/create-checkout-session") {
    try {
      if (!stripeSecretKey || !stripePriceId) {
        sendJson(response, 503, {
          error: "Configuration Stripe incomplète. Renseigne STRIPE_SECRET_KEY et STRIPE_PRICE_ID."
        });
        return;
      }

      const body = JSON.parse(await readRequestBody(request) || "{}");
      const email = String(body.email || "").trim();
      const baseUrl = baseUrlForRequest(request);
      const params = new URLSearchParams();

      params.set("mode", "payment");
      params.set("line_items[0][price]", stripePriceId);
      params.set("line_items[0][quantity]", "1");
      params.set("success_url", `${baseUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
      params.set("cancel_url", `${baseUrl}/?checkout=cancelled`);
      params.set("metadata[product]", "EnBref+");

      if (email) {
        params.set("customer_email", email);
      }

      const stripeResponse = await stripeRequest("/checkout/sessions", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded"
        },
        body: params
      });

      const data = await stripeResponse.json();

      if (!stripeResponse.ok) {
        sendJson(response, stripeResponse.status, {
          error: data.error?.message || "Impossible de créer la session Stripe."
        });
        return;
      }

      sendJson(response, 200, {
        id: data.id,
        url: data.url
      });
    } catch (error) {
      sendJson(response, 500, { error: error.message || "Erreur serveur." });
    }

    return;
  }

  if (request.method === "GET" && url.pathname === "/api/checkout-session") {
    try {
      if (!stripeSecretKey) {
        sendJson(response, 503, {
          error: "STRIPE_SECRET_KEY manquante."
        });
        return;
      }

      const sessionId = String(url.searchParams.get("session_id") || "").trim();

      if (!sessionId) {
        sendJson(response, 400, { error: "session_id manquant." });
        return;
      }

      const stripeResponse = await stripeRequest(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
      const data = await stripeResponse.json();

      if (!stripeResponse.ok) {
        sendJson(response, stripeResponse.status, {
          error: data.error?.message || "Session Stripe introuvable."
        });
        return;
      }

      sendJson(response, 200, {
        id: data.id,
        payment_status: data.payment_status,
        customer_email: data.customer_details?.email || data.customer_email || "",
        amount_total: data.amount_total,
        currency: data.currency
      });
    } catch (error) {
      sendJson(response, 500, { error: error.message || "Erreur serveur." });
    }

    return;
  }

  if (request.method === "POST" && url.pathname === "/api/simplify") {
    try {
      const body = JSON.parse(await readRequestBody(request));
      const text = String(body.text || "").trim();
      const mode = String(body.mode || "simple").trim();

      if (!text) {
        sendJson(response, 400, { error: "Texte vide." });
        return;
      }

      if (text.length > maxTextLength) {
        sendJson(response, 413, {
          error: `Texte trop long. La version gratuite accepte ${maxTextLength} caractères maximum.`,
          upgradeRequired: true,
          subscriptionPrice
        });
        return;
      }

      const usage = usageFor(request);

      if (usage.remaining <= 0) {
        sendJson(response, 402, {
          error: `Limite gratuite atteinte : ${freeLimit} simplifications IA par jour.`,
          upgradeRequired: true,
          subscriptionPrice
        });
        return;
      }

      const result = await simplifyWithOpenAI(text, mode);

      if (!result.error) {
        usageByClient.set(usage.key, usage.used + 1);
      }

      sendJson(response, result.error ? 503 : 200, {
        ...result,
        remaining: Math.max(0, usage.remaining - (result.error ? 0 : 1)),
        freeLimit,
        subscriptionPrice
      });
    } catch (error) {
      sendJson(response, 500, { error: error.message || "Erreur serveur." });
    }

    return;
  }

  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Méthode non autorisée." });
    return;
  }

  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = join(root, pathname.replace(/^\/+/, ""));

  try {
    const file = await readFile(filePath);
    response.writeHead(200, {
      "content-type": mimeTypes[extname(filePath)] || "application/octet-stream"
    });
    response.end(file);
  } catch {
    sendJson(response, 404, { error: "Fichier introuvable." });
  }
}

function startServer(port, fallbackToRandom = true) {
  const server = createServer(handleRequest);

  server.on("error", error => {
    if (error.code === "EADDRINUSE" && fallbackToRandom && port !== 0) {
      server.close(() => startServer(0, false));
      return;
    }

    throw error;
  });

  server.listen({ port, host }, () => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;

    console.log(`EnBref est disponible sur http://${host}:${actualPort}`);
    console.log(`Mode IA : ${process.env.OPENAI_API_KEY ? `actif avec ${model}` : "inactif, moteur local seulement"}`);
    console.log(`Paiement : ${stripeSecretKey && stripePriceId ? "actif" : "inactif (STRIPE_SECRET_KEY / STRIPE_PRICE_ID manquants)"}`);
  });
}

startServer(preferredPort);
