// ─────────────────────────────────────────────────────────────────────────────
//  config.js — hier staan alle instellingen en sleutels. Alleen dit bestand
//  hoef je aan te passen (zie README.md, stap 1 t/m 5).
//
//  Let op: dit bestand is gewoon zichtbaar in de browser. Dat is bij Firebase
//  normaal: de web-config is publiek, je data wordt beschermd door
//  firestore.rules. Zet hier NOOIT een geheime sleutel (zoals een Cloudinary
//  "API secret") neer.
// ─────────────────────────────────────────────────────────────────────────────

// 1) Firebase  →  console.firebase.google.com → Projectinstellingen → "Jouw apps" → Web-app
export const firebaseConfig = {
  apiKey: "AIzaSyCZPNoa6472SujHqtWfwy0vTI1wnqEZ0Wo",
  authDomain: "better-okr.firebaseapp.com",
  projectId: "better-okr",
  storageBucket: "better-okr.firebasestorage.app",
  messagingSenderId: "205539421444",
  appId: "1:205539421444:web:62c1b91ac540946ec13451"
};

// 2) Cloudinary (gratis, voor plaatjes en bestanden)  →  zie README stap 4
export const CLOUDINARY = {
  cloudName: "PLAK_HIER",     // staat links boven op je Cloudinary-dashboard
  uploadPreset: "PLAK_HIER"   // naam van je "Unsigned" upload preset
};

export const SETTINGS = {
  // Gebruikersnamen worden intern omgezet naar een nep-e-mailadres:
  //   "sam"  →  "sam@kkk-chat.app"   (er wordt nooit een mail naartoe gestuurd)
  // Verander dit NIET als er al accounts zijn, en pas het dan ook aan in firestore.rules.
  emailDomain: "kkk-chat.app",

  maxFileMB: 10,          // gratis Cloudinary staat 10 MB per bestand toe
  maxGroupMembers: 50,
  messagesPerPage: 60
};
