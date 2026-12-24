const localTesting = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const firebaseConfig = localTesting ? {
  apiKey: "fake-api-key",
  authDomain: "demo-chikobot.firebaseapp.com",
  databaseURL: "http://127.0.0.1:9000/?ns=demo-chikobot",
  projectId: "demo-chikobot",
  appId: "1:000000000000:web:0000000000000000000000",
} : {
  apiKey: "AIzaSyBDHTT4aDea7-uPkGpAW0Cf6eq5EcS_Up8",
  authDomain: "chiko-server.firebaseapp.com",
  databaseURL: "https://chiko-server-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "chiko-server",
  storageBucket: "chiko-server.firebasestorage.app",
  messagingSenderId: "726450766024",
  appId: "1:726450766024:web:4dc57873edbeb05232e5fd",
  measurementId: "G-BL5QQCGS9Z",
};

if (firebase.apps.length === 0) {
  firebase.initializeApp(firebaseConfig);
}

if (localTesting) {
  firebase.auth().useEmulator("http://127.0.0.1:9099");
  firebase.database().useEmulator("127.0.0.1", 9000);
} else firebase.analytics.isSupported().then((supported) => {
  if (supported) {
    firebase.analytics();
  }
}).catch((error) => {
  console.warn("Analytics is unavailable:", error);
});

const presenceAuth = firebase.auth();
if (typeof presenceAuth.onAuthStateChanged === "function") {
  let activePresence = null;
  let presenceGeneration = 0;
  presenceAuth.onAuthStateChanged((user) => {
    const generation = ++presenceGeneration;
    if (activePresence) {
      activePresence.connectedRef.off("value", activePresence.listener);
      if (activePresence.heartbeat !== null) clearInterval(activePresence.heartbeat);
      activePresence.connectionRef.remove().catch((error) => {
        console.warn("Unable to clear web presence:", error);
      });
      activePresence = null;
    }
    if (!user || user.isAnonymous) return;

    const database = firebase.database();
    const directoryRef = database.ref(`users/${user.uid}/directory`);
    if (user.email) {
      directoryRef.set({email: user.email}).catch((error) => {
        console.warn("Unable to update the user directory:", error);
      });
    }
    const connectionRef = database.ref(`users/${user.uid}/webPresence`).push();
    const connectedRef = database.ref(".info/connected");
    let heartbeat = null;
    const listener = async (snapshot) => {
      if (generation !== presenceGeneration) return;
      if (snapshot.val() !== true) {
        if (heartbeat !== null) clearInterval(heartbeat);
        heartbeat = null;
        return;
      }
      try {
        await connectionRef.onDisconnect().remove();
        await connectionRef.set(firebase.database.ServerValue.TIMESTAMP);
      } catch (error) {
        console.warn("Unable to publish web presence:", error);
        return;
      }
      if (generation !== presenceGeneration) return;
      if (heartbeat !== null) clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        connectionRef.set(firebase.database.ServerValue.TIMESTAMP).catch((error) => {
          console.warn("Unable to refresh web presence:", error);
        });
      }, 15000);
      activePresence.heartbeat = heartbeat;
    };
    activePresence = {connectedRef, connectionRef, heartbeat, listener};
    connectedRef.on("value", listener);
  });
}
