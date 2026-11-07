# Hướng dẫn cấu hình Firebase cho CoolBox

## 1. Tạo Firebase Project

1. Truy cập [Firebase Console](https://console.firebase.google.com/)
2. Click **"Add project"** (Thêm dự án)
3. Đặt tên project: `coolbox-app` (hoặc tên bạn muốn)
4. Bỏ chọn Google Analytics nếu không cần
5. Click **"Create project"**

## 2. Thiết lập Realtime Database

1. Trong Firebase Console, chọn **"Realtime Database"** từ menu bên trái
2. Click **"Create Database"**
3. Chọn vị trí: **"United States (us-central1)"** hoặc gần bạn nhất
4. Chọn chế độ: **"Start in test mode"** (sau này sẽ cấu hình rules)
5. Click **"Enable"**

## 3. Cấu hình Security Rules

Trong tab **"Rules"** của Realtime Database, thay đổi rules:

```json
{
  "rules": {
    "devices": {
      "$deviceId": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

**Lưu ý:** Đây là rules đơn giản cho testing. Production nên thêm authentication.

## 4. Lấy thông tin cấu hình cho App (React Native)

1. Trong Firebase Console, click biểu tượng bánh răng ⚙️ → **"Project settings"**
2. Kéo xuống phần **"Your apps"**
3. Click biểu tượng **Web** `</>` để thêm web app
4. Đặt tên app: `CoolBox Mobile`
5. **KHÔNG** chọn "Firebase Hosting"
6. Click **"Register app"**
7. Copy thông tin `firebaseConfig`

### Cập nhật file App

Mở file `src/config/firebase.ts` và thay đổi:

```typescript
const firebaseConfig = {
  apiKey: "AIzaSyXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
  authDomain: "coolbox-app.firebaseapp.com",
  databaseURL: "https://coolbox-app-default-rtdb.firebaseio.com",
  projectId: "coolbox-app",
  storageBucket: "coolbox-app.appspot.com",
  messagingSenderId: "123456789012",
  appId: "1:123456789012:web:abcdef1234567890"
};
```

## 5. Lấy Database Secret cho ESP32

1. Trong Firebase Console, vào **"Realtime Database"**
2. Click tab **"Data"**, copy URL database:
   - Ví dụ: `https://coolbox-app-default-rtdb.firebaseio.com`
3. Click biểu tượng bánh răng ⚙️ → **"Project settings"**
4. Chọn tab **"Service accounts"**
5. Click **"Database secrets"**
6. Click **"Show"** và copy secret token

### Cập nhật code ESP32

Mở file `coolbox_firmware/coolbox_tft_ui_hw/coolbox_tft_ui/coolbox_firebase.h`:

```cpp
#define FIREBASE_HOST "coolbox-app-default-rtdb.firebaseio.com"
#define FIREBASE_AUTH "your_database_secret_here"
```

## 6. Cài đặt thư viện ESP32

Trong Arduino IDE:

1. Vào **Sketch** → **Include Library** → **Manage Libraries**
2. Tìm và cài đặt: **"Firebase ESP32 Client"** by Mobizt

## 7. Tích hợp Firebase vào code ESP32 chính

Mở file `coolbox_tft_ui.ino` và thêm:

```cpp
#include "coolbox_firebase.h"

// Trong setup()
void setup() {
    // ... existing setup code ...
    
    // Khởi tạo Firebase sau khi WiFi đã kết nối
    if (WiFi.status() == WL_CONNECTED) {
        firebase.begin();
    }
}

// Trong loop()
void loop() {
    static unsigned long lastFirebaseUpdate = 0;
    static unsigned long lastCommandRead = 0;
    unsigned long now = millis();
    
    // Gửi trạng thái lên Firebase mỗi 5 giây
    if (now - lastFirebaseUpdate >= 5000) {
        lastFirebaseUpdate = now;
        
        firebase.updateState(
            currentTemperature,
            targetTemperature,
            peltierOn,
            peltierPercent,
            fanSpeed,
            autoMode,
            WiFi.status() == WL_CONNECTED
        );
    }
    
    // Đọc lệnh từ Firebase mỗi 2 giây
    if (now - lastCommandRead >= 2000) {
        lastCommandRead = now;
        
        float newSetpoint;
        bool newPeltierOn;
        int newPeltierPercent;
        int newFanSpeed;
        bool newAutoMode;
        
        if (firebase.readCommands(newSetpoint, newPeltierOn, newPeltierPercent, 
                                   newFanSpeed, newAutoMode)) {
            // Áp dụng lệnh mới
            targetTemperature = newSetpoint;
            peltierOn = newPeltierOn;
            peltierPercent = newPeltierPercent;
            fanSpeed = newFanSpeed;
            autoMode = newAutoMode;
            
            // Cập nhật hardware
            applySettings();
        }
    }
    
    // ... existing loop code ...
}
```

## 8. Cấu trúc dữ liệu Firebase

```
/devices
  /coolbox-001
    /state                    (ESP32 ghi, App đọc)
      - temperature: 15.5
      - targetTemperature: 10
      - peltierOn: true
      - peltierPercent: 70
      - fanSpeed: 60
      - autoMode: true
      - wifiConnected: true
      - lastUpdate: 1234567890
    /commands                 (App ghi, ESP32 đọc)
      - setpoint: 10
      - peltier:
          on: true
          percent: 70
      - fan:
          percent: 60
      - auto:
          enabled: true
      - timestamp: 1234567890
```

## 9. Test kết nối

### Test App:

```bash
cd CoolBox-main/CoolBox-main
npm start
```

Quét QR code với Expo Go app trên điện thoại.

### Test ESP32:

1. Upload code lên ESP32
2. Mở Serial Monitor (115200 baud)
3. Kiểm tra log:
   - `[Firebase] Initializing...`
   - `[Firebase] Connected successfully!`
   - `[Firebase] State updated`

### Test trong Firebase Console:

1. Vào **Realtime Database** → tab **"Data"**
2. Bạn sẽ thấy:
   ```
   /devices
     /coolbox-001
       /state
         temperature: 20.5
         ...
   ```

## 10. Gỡ lỗi

### App không kết nối:
- Kiểm tra `firebaseConfig` trong `src/config/firebase.ts`
- Kiểm tra WiFi trên điện thoại
- Xem console log: `npm start` và check terminal

### ESP32 không kết nối:
- Kiểm tra `FIREBASE_HOST` và `FIREBASE_AUTH`
- Kiểm tra WiFi ESP32: `WiFi.status() == WL_CONNECTED`
- Check Serial Monitor để xem error messages
- Thử ping Firebase URL: `ping coolbox-app-default-rtdb.firebaseio.com`

### Lệnh từ App không đến ESP32:
- Check Firebase Console → Data → `/devices/coolbox-001/commands`
- Xem timestamp có cập nhật không
- Check Serial Monitor ESP32 xem có log `[Firebase] New setpoint:` không

## 11. Bảo mật Production

Khi deploy production:

1. **Bật Authentication:**
   ```bash
   cd CoolBox-main/CoolBox-main
   npm install --legacy-peer-deps @react-native-firebase/auth
   ```

2. **Cập nhật Security Rules:**
   ```json
   {
     "rules": {
       "devices": {
         "$deviceId": {
           ".read": "auth != null",
           ".write": "auth != null"
         }
       }
     }
   }
   ```

3. **Sử dụng Environment Variables:**
   - Không commit Firebase config vào git
   - Dùng `.env` file cho sensitive data

## Hoàn thành! 🎉

Giờ app của bạn sẽ:
- ✅ Hiển thị màn hình WiFi Discovery khi mở
- ✅ Kết nối Firebase thay vì kết nối trực tiếp ESP32
- ✅ Không bị crash do xung đột tín hiệu WiFi
- ✅ Điều khiển ESP32 qua Firebase Realtime Database
