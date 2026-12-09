if (typeof firebase === 'undefined') throw new Error('hosting/init-error: Firebase SDK not detected. You must include it before /__/firebase/init.js');
firebase.initializeApp({
  "apiKey": "AIzaSyBDHTT4aDea7-uPkGpAW0Cf6eq5EcS_Up8",
  "appId": "1:726450766024:web:4dc57873edbeb05232e5fd",
  "authDomain": "chiko-server.firebaseapp.com",
  "databaseURL": "https://chiko-server-default-rtdb.europe-west1.firebasedatabase.app",
  "measurementId": "G-BL5QQCGS9Z",
  "messagingSenderId": "726450766024",
  "projectId": "chiko-server",
  "storageBucket": "chiko-server.firebasestorage.app"
});