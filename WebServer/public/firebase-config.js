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
