# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 2.03 MB（2130242 bytes） |
| 還原後的 zip | 1.50 MB（1576932 bytes） |
| zip 的 SHA-256 | `38d3174d5b63816b035f9d251ea0c61b3986249699cd1c89141804b9101f1d71` |
| 對應的內容 | tree `d12939461957123ce1ecc92f61e412bec1fa1d28`（和這個檔案同一個 commit，不含 dist/） |

## 還原

Linux、macOS：

```
base64 -d early-detection-lab.zip.b64 > early-detection-lab.zip
sha256sum early-detection-lab.zip
```

Windows：

```
certutil -decode early-detection-lab.zip.b64 early-detection-lab.zip
certutil -hashfile early-detection-lab.zip SHA256
```

SHA-256 要和上表一樣。解開之後先讀 `HANDOFF.md`。
