# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.53 MB（3706602 bytes） |
| 還原後的 zip | 2.62 MB（2743848 bytes） |
| zip 的 SHA-256 | `c8face8f329d551e69ae5a715ce62ac2604bfa563782f69556a6fe103a8b74f4` |
| 對應的內容 | tree `e9fb239985b9cc14b6a2ee0522ae3d331f14db7c`（和這個檔案同一個 commit，不含 dist/） |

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
