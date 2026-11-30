import { nextReview } from "./study.js";

export async function connectCloud(config) {
  const sdk = "https://www.gstatic.com/firebasejs/13.4.0/";
  const [firebase, authSdk, firestore] = await Promise.all([
    import(sdk + "firebase-app.js"),
    import(sdk + "firebase-auth.js"),
    import(sdk + "firebase-firestore.js"),
  ]);
  const instance = firebase.initializeApp(config);
  const auth = authSdk.getAuth(instance);
  const database = firestore.getFirestore(instance);
  const userCollection = (uid, name) => firestore.collection(database, "users", uid, name);

  return {
    watchAuth(onUser, onError) {
      return authSdk.onAuthStateChanged(auth, onUser, onError);
    },
    async register(nickname, email, password) {
      const { user } = await authSdk.createUserWithEmailAndPassword(auth, email, password);
      await authSdk.updateProfile(user, { displayName: nickname });
      return user;
    },
    signIn(email, password) {
      return authSdk.signInWithEmailAndPassword(auth, email, password);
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
        for (const { id, ...card } of cards.slice(offset, offset + 400)) {
          batch.set(firestore.doc(collection, id), card);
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
  };
}
