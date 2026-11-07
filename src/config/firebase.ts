import { getApp, getApps, initializeApp } from 'firebase/app';
import { getDatabase } from 'firebase/database';

const firebaseConfig = {
  apiKey: 'AIzaSyDaLkyXXOpLFMxebG8IVkJ4TXA2X5IEITE',
  authDomain: 'coolbox-c6ac0.firebaseapp.com',
  databaseURL: 'https://coolbox-c6ac0-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'coolbox-c6ac0',
  storageBucket: 'coolbox-c6ac0.firebasestorage.app',
  messagingSenderId: '731006084751',
  appId: '1:731006084751:web:3ff5a79ca5ed9ca85932fa',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const database = getDatabase(app);