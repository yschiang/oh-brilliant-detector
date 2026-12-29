# Base64 版本

[`early-detection-lab.zip.b64`](early-detection-lab.zip.b64) 是整個資料夾的 zip（只少 dist/ 自己），轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 7.04 MB（7379506 bytes） |
| 還原後的 zip | 5.21 MB（5462750 bytes） |
| zip 的 SHA-256 | `41fc26bb21931f7ee0790446e3989676516434a5b860f00be67a793a460a0e3e` |
| 對應的內容 | tree `6c4473e7a5fd76fd62e8052666485159c7d83b88`（和這個檔案同一個 commit，不含 dist/） |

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
