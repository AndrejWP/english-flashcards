import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { firebaseConfig } from "../firebase-config.js";

const accounts = [];
const documents = [];

async function request(label, url, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data.error?.message;
    const suffix = typeof code === "string" && /^[A-Z_]+$/.test(code) ? " (" + code + ")" : "";
    throw new Error(label + " returned HTTP " + response.status + suffix);
  }
  return data;
}

function auth(action, body) {
  const url = new URL("https://identitytoolkit.googleapis.com/v1/accounts:" + action);
  url.searchParams.set("key", firebaseConfig.apiKey);
  return request(action, url, { method: "POST", body });
}

async function createProfile() {
  const credentials = {
    email: "flashcards-test-" + randomUUID() + "@example.com",
    password: randomUUID(),
    returnSecureToken: true,
  };
  const account = await auth("signUp", credentials);
  accounts.push(account);
  return { account, credentials };
}

function firestore(path, account, method, body) {
  const base = "https://firestore.googleapis.com/v1/projects/" + firebaseConfig.projectId
    + "/databases/(default)/documents/";
  return request(method + " Firestore", base + path, { method, body, token: account.idToken });
}

try {
  const { account: first, credentials } = await createProfile();
  const { account: anotherUser } = await createProfile();
  const userPath = "users/" + first.localId;
  const cardId = randomUUID();
  const cardPath = userPath + "/cards/" + cardId;
  const reviewPath = userPath + "/reviews/" + cardId;
  const reviewTime = String(Date.now() + 86400000);
  await firestore(cardPath, first, "PATCH", { fields: {
    english: { stringValue: "neighbour" },
    translation: { stringValue: "сосед" },
    example: { stringValue: "My neighbour is away." },
  } });
  documents.push({ path: cardPath, account: first });
  await firestore(reviewPath, first, "PATCH", { fields: {
    step: { integerValue: "1" },
    nextAt: { integerValue: reviewTime },
    rating: { stringValue: "known" },
  } });
  documents.push({ path: reviewPath, account: first });

  const second = await auth("signInWithPassword", credentials);
  assert.equal(second.localId, first.localId, "Both sessions belong to the same profile");
  const [myCards, myReviews, otherCards, otherReviews] = await Promise.all([
    firestore(userPath + "/cards", second, "GET"),
    firestore(userPath + "/reviews", second, "GET"),
    firestore("users/" + anotherUser.localId + "/cards", anotherUser, "GET"),
    firestore("users/" + anotherUser.localId + "/reviews", anotherUser, "GET"),
  ]);
  assert.equal(myCards.documents?.[0]?.fields?.english?.stringValue, "neighbour");
  assert.equal(myReviews.documents?.[0]?.fields?.nextAt?.integerValue, reviewTime);
  assert.equal(otherCards.documents?.length ?? 0, 0);
  assert.equal(otherReviews.documents?.length ?? 0, 0);
  console.log("Card and review restored after a new sign-in. The other profile has its own empty collections.");
} finally {
  const docCleanup = await Promise.allSettled(documents.map(({ path, account }) => firestore(path, account, "DELETE")));
  const accountCleanup = await Promise.allSettled(accounts.map(({ idToken }) => auth("delete", { idToken })));
  if ([...docCleanup, ...accountCleanup].some((result) => result.status === "rejected")) {
    throw new Error("Could not remove all temporary test records");
  }
}
