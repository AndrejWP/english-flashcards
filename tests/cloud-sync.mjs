import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as firebase from "firebase/app";
import * as authSdk from "firebase/auth";
import * as firestoreSdk from "firebase/firestore";
import { connectCloud } from "../cloud.js";
import { firebaseConfig } from "../firebase-config.js";
import { isNicknameAccount } from "../nickname.js";

const accounts = [];
const documents = [];
const cloud = await connectCloud(firebaseConfig, [firebase, authSdk, firestoreSdk]);
const testNickname = () => "Тест " + randomUUID().slice(0, 8);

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

async function createLegacyProfile() {
  const credentials = {
    email: "flashcards-test-" + randomUUID() + "@example.com",
    password: randomUUID(),
    returnSecureToken: true,
  };
  const account = await auth("signUp", credentials);
  accounts.push(account);
  return { account, credentials };
}

async function keepAccount(user) {
  const account = { localId: user.uid, idToken: await user.getIdToken() };
  accounts.push(account);
  return account;
}

function firestore(path, account, method, body) {
  const base = "https://firestore.googleapis.com/v1/projects/" + firebaseConfig.projectId
    + "/databases/(default)/documents/";
  return request(method + " Firestore", base + path, { method, body, token: account.idToken });
}

function trackCard(account, card) {
  for (const name of ["cards", "reviews"]) {
    documents.push({ path: "users/" + account.localId + "/" + name + "/" + card.id, account });
  }
}

async function writeCard(account, english) {
  const card = { id: randomUUID(), english, translation: "проверка", example: "", details: {
    senses: [{ translation: "сосед", definition: "A person who lives nearby.", example: "My neighbour is away.", pos: "существительное" }],
  } };
  trackCard(account, card);
  await cloud.saveCards(account.localId, [card]);
  const review = await cloud.saveReview(account.localId, card, true);
  return { card, review };
}

function readProfile(account) {
  return Promise.all([
    firestore("users/" + account.localId + "/cards", account, "GET"),
    firestore("users/" + account.localId + "/reviews", account, "GET"),
  ]);
}

try {
  const nickname = testNickname();
  const password = randomUUID();
  const firstUser = await cloud.registerNickname(nickname, password);
  const first = await keepAccount(firstUser);
  assert.ok(isNicknameAccount(firstUser));
  assert.equal(firstUser.displayName, nickname);
  const { card, review } = await writeCard(first, "neighbour");
  await cloud.signOut();
  await assert.rejects(() => cloud.registerNickname(nickname.toUpperCase(), randomUUID()), {
    code: "auth/email-already-in-use",
  });

  const { user: returningUser } = await cloud.signInNickname(" " + nickname.toUpperCase() + " ", password);
  assert.equal(returningUser.uid, first.localId, "Both sessions belong to the same nickname");
  const returning = { localId: returningUser.uid, idToken: await returningUser.getIdToken() };
  const [myCards, myReviews] = await readProfile(returning);
  assert.equal(myCards.documents?.[0]?.fields?.english?.stringValue, card.english);
  assert.equal(myCards.documents?.[0]?.fields?.details?.mapValue?.fields?.senses?.arrayValue?.values?.[0]?.mapValue?.fields?.example?.stringValue, card.details.senses[0].example);
  assert.equal(myReviews.documents?.[0]?.fields?.nextAt?.integerValue, String(review.nextAt));

  const catalogueEntry = { ...card, id: "catalog:test:" + card.id };
  documents.push({ path: "users/" + first.localId + "/reviews/" + catalogueEntry.id, account: first });
  await cloud.carryCatalogReviews(first.localId, [{ id: catalogueEntry.id, legacyId: card.id }]);
  const sourceReviewPath = "users/" + first.localId + "/reviews/" + catalogueEntry.id;
  assert.equal((await firestore(sourceReviewPath, returning, "GET")).fields.rating.stringValue, "known");
  await cloud.saveReview(first.localId, catalogueEntry, false);
  await cloud.carryCatalogReviews(first.localId, [{ id: catalogueEntry.id, legacyId: card.id }]);
  assert.equal((await firestore(sourceReviewPath, returning, "GET")).fields.rating.stringValue, "again");
  assert.equal((await firestore("users/" + first.localId + "/reviews/" + card.id, returning, "GET")).fields.rating.stringValue, "known");
  console.log("Dictionary details persist and catalogue reviews remain separate from personal reviews.");

  const anotherUser = await keepAccount(await cloud.registerNickname(testNickname(), randomUUID()));
  const [otherCards, otherReviews] = await readProfile(anotherUser);
  assert.equal(otherCards.documents?.length ?? 0, 0);
  assert.equal(otherReviews.documents?.length ?? 0, 0);
  console.log("Nickname signup, unique names, sign-in after logout, and separate profile data passed.");

  const { account: legacy, credentials } = await createLegacyProfile();
  await cloud.signIn(credentials.email, credentials.password);
  const legacyData = await writeCard(legacy, "leftovers");
  const newNickname = testNickname();
  const newPassword = randomUUID();
  const { user: migratedUser } = await cloud.migrateLegacy(legacy.localId, newNickname, newPassword);
  const migrated = await keepAccount(migratedUser);
  trackCard(migrated, legacyData.card);
  const [migratedCards, migratedReviews] = await readProfile(migrated);
  assert.equal(migratedCards.documents?.[0]?.fields?.english?.stringValue, legacyData.card.english);
  assert.equal(migratedReviews.documents?.[0]?.fields?.nextAt?.integerValue, String(legacyData.review.nextAt));

  await cloud.saveReview(migrated.localId, legacyData.card, false);
  await cloud.signIn(credentials.email, credentials.password);
  const { user: retriedUser } = await cloud.migrateLegacy(legacy.localId, newNickname, newPassword);
  assert.equal(retriedUser.uid, migrated.localId);
  const [, retriedReviews] = await readProfile(migrated);
  assert.equal(retriedReviews.documents?.[0]?.fields?.rating?.stringValue, "again");
  console.log("Migration restored legacy cards and reviews. Retrying preserved newer progress.");
} finally {
  const docCleanup = await Promise.allSettled(documents.map(({ path, account }) => firestore(path, account, "DELETE")));
  const accountCleanup = await Promise.allSettled(accounts.map(({ idToken }) => auth("delete", { idToken })));
  await firebase.deleteApp(firebase.getApp());
  if ([...docCleanup, ...accountCleanup].some((result) => result.status === "rejected")) {
    throw new Error("Could not remove all temporary test records");
  }
}
