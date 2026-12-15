/* MAVYREN AI — Firebase web client bootstrap.
 * Public Firebase web configuration only. Never put service-account credentials here.
 * Auth/data migration is intentionally staged; current Supabase-backed features remain active.
 */
(function () {
  'use strict';

  const config = {
    apiKey: "AIzaSyDDFEqBGwWRnQDOTqZtyF61-083bsrsoP4",
    authDomain: "nova-ai-b6481.firebaseapp.com",
    projectId: "nova-ai-b6481",
    storageBucket: "nova-ai-b6481.firebasestorage.app",
    messagingSenderId: "277299524659",
    appId: "1:277299524659:web:a4e153f5b2244c3d705f46",
    measurementId: "G-J0X0HKL348"
  };

  try {
    if (!window.firebase) {
      throw new Error('Firebase SDK не загрузился. Проверь подключение к интернету.');
    }

    const app = window.firebase.apps.length
      ? window.firebase.app()
      : window.firebase.initializeApp(config);

    window.NOVA_FIREBASE_CONFIG = config;
    window.NOVA_FIREBASE = {
      app,
      auth: window.firebase.auth(),
      db: window.firebase.firestore(),
      ready: true
    };

    console.info('[MAVYREN] Firebase client initialized:', config.projectId);
    window.dispatchEvent(new CustomEvent('nova-firebase-ready'));
  } catch (error) {
    window.NOVA_FIREBASE = { ready: false, error };
    console.error('[MAVYREN] Firebase initialization failed:', error);
  }
})();
