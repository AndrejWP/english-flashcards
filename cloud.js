import { nicknameLogin } from "./nickname.js";
import { nextReview } from "./study.js";

function loadBrowserFirebase() {
  const sdk = "https://www.gstatic.com/firebasejs/13.4.0/";
  return Promise.all([
    import(sdk + "firebase-app.js"),
    import(sdk + "firebase-auth.js"),
    import(sdk + "firebase-firestore.js"),
  ]);
}

export async function connectCloud(config, modules) {
  const [firebase, authSdk, firestore] = modules ?? await loadBrowserFirebase();
  const instance = firebase.initializeApp(config);
  const auth = authSdk.getAuth(instance);
  const database = firestore.getFirestore(instance);
  const userCollection = (uid, name, db = database) => firestore.collection(db, "users", uid, name);

  async function createNicknameAccount(targetAuth, login, password) {
    const { user } = await authSdk.createUserWithEmailAndPassword(targetAuth, login.email, password);
    await authSdk.updateProfile(user, { displayName: login.nickname });
    return user;
  }

  async function copyMissingDocuments(source, target, targetDatabase) {
    const { docs } = await firestore.getDocsFromServer(source);
    for (let offset = 0; offset < docs.length; offset += 100) {
      const entries = docs.slice(offset, offset + 100);
      await firestore.runTransaction(targetDatabase, async (transaction) => {
        const references = entries.map((entry) => firestore.doc(target, entry.id));
        const existing = await Promise.all(references.map((reference) => transaction.get(reference)));
        for (const [index, document] of existing.entries()) {
          if (!document.exists()) transaction.set(references[index], entries[index].data());
        }
      });
    }
  }

  return {
    watchAuth(onUser, onError) {
      return authSdk.onAuthStateChanged(auth, onUser, onError);
    },
    async registerNickname(nickname, password) {
      return createNicknameAccount(auth, await nicknameLogin(nickname), password);
    },
    async signInNickname(nickname, password) {
      const { email } = await nicknameLogin(nickname);
      return authSdk.signInWithEmailAndPassword(auth, email, password);
    },
    signIn(email, password) {
      return authSdk.signInWithEmailAndPassword(auth, email, password);
    },
    async migrateLegacy(sourceUid, nickname, password) {
      const login = await nicknameLogin(nickname);
      // Keep the source session signed in until both collections have been copied.
      const targetApp = firebase.initializeApp(config, "profile-transfer");
      try {
        const targetAuth = authSdk.initializeAuth(targetApp, { persistence: authSdk.inMemoryPersistence });
        const targetDatabase = firestore.getFirestore(targetApp);
        let targetUser;
        try {
          targetUser = await createNicknameAccount(targetAuth, login, password);
        } catch (error) {
          if (error.code !== "auth/email-already-in-use") throw error;
          ({ user: targetUser } = await authSdk.signInWithEmailAndPassword(targetAuth, login.email, password));
        }

        for (const name of ["cards", "reviews"]) {
          const source = userCollection(sourceUid, name);
          const target = userCollection(targetUser.uid, name, targetDatabase);
          await copyMissingDocuments(source, target, targetDatabase);
        }
      } finally {
        await firebase.deleteApp(targetApp);
      }
      return authSdk.signInWithEmailAndPassword(auth, login.email, password);
    },
    signOut() {
      return authSdk.signOut(auth);
    },
    resetPassword(email) {
      return authSdk.sendPasswordResetEmail(auth, email);
    },
    watchCards(uid, onCards, onError) {
      return firestore.onSnapshot(userCollection(uid, "cards"), (snapshot) => {
        onCards(snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id })));
      }, onError);
    },
    watchReviews(uid, onReviews, onError) {
      return firestore.onSnapshot(userCollection(uid, "reviews"), (snapshot) => {
        onReviews(new Map(snapshot.docs.map((entry) => [entry.id, entry.data()])));
      }, onError);
    },
    async saveCards(uid, cards) {
      const collection = userCollection(uid, "cards");
      for (let offset = 0; offset < cards.length; offset += 400) {
        const batch = firestore.writeBatch(database);
        for (const { id, english, translation, example = "", details } of cards.slice(offset, offset + 400)) {
          const card = { english, translation, example };
          if (details && Object.keys(details).length) card.details = details;
          batch.set(firestore.doc(collection, id), card, { merge: true });
        }
        await batch.commit();
      }
    },
    async saveReview(uid, card, correct) {
      const document = firestore.doc(userCollection(uid, "reviews"), card.id);
      return firestore.runTransaction(database, async (transaction) => {
        const existing = await transaction.get(document);
        const updated = nextReview(existing.data(), correct);
        transaction.set(document, updated);
        return updated;
      });
    },
    async carryCatalogReviews(uid, links) {
      if (!links.length) return;
      const collection = userCollection(uid, "reviews");
      await firestore.runTransaction(database, async (transaction) => {
        const changes = await Promise.all(links.map(async ({ id, legacyId }) => {
          const previous = firestore.doc(collection, legacyId);
          const target = firestore.doc(collection, id);
          const [old, current] = await Promise.all([transaction.get(previous), transaction.get(target)]);
          return { target, review: old.data(), exists: current.exists() };
        }));
        for (const { target, review, exists } of changes) {
          if (review && !exists) transaction.set(target, review);
        }
      });
    },
  };
}
