// 파이어베이스 웹 앱 설정 (공개돼도 되는 식별자. 보안은 Firestore 보안 규칙이 담당)
// 아래 apiKey 는 파이어베이스 웹용 공개 식별자예요. Claude·Meta API 키는 PC 서버의 .env 에만 있어요.
export const FIREBASE = {
  apiKey: "AIzaSyCtusz9pacgHJUbGz3WfDmis8V0wMgJOZ0",
  authDomain: "muse-studio-ad957.firebaseapp.com",
  projectId: "muse-studio-ad957",
  storageBucket: "muse-studio-ad957.firebasestorage.app",
  messagingSenderId: "1079715964046",
  appId: "1:1079715964046:web:e504d7ffb9234f1dd9d5df",
};
// Cloud Messaging > 웹 푸시 인증서 > 키 쌍 (공개 키)
export const VAPID_KEY = "BIjvpjLB7QJ75eBWLZYqm3pqO02gVpic1q3MjI6JO8MNHSMUvvGw2ubBKzStSUAqCqTSFq83gHDG6NoMSNppCog";
export const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
