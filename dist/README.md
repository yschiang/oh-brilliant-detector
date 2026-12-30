# Base64 版本

[`early-detection-lab.zip.b64`](early-detection-lab.zip.b64) 是整個資料夾的 zip（只少 dist/ 自己），轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 7.11 MB（7452948 bytes） |
| 還原後的 zip | 5.26 MB（5517116 bytes） |
| zip 的 SHA-256 | `ef2d814a879100882692af9cd134abb94067694f2ecfa145cd8cd8af67f23cf4` |
| 對應的內容 | tree `98c241487a3f13d5c9386b3eff050669d98f6191`（和這個檔案同一個 commit，不含 dist/） |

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
