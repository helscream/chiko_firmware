const firebaseConfig = {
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

firebase.analytics.isSupported().then((supported) => {
  if (supported) {
    firebase.analytics();
  }
}).catch((error) => {
  console.warn("Firebase Analytics is unavailable:", error);
});
