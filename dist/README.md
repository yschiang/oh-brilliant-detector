# Base64 版本

[`early-detection-lab.zip.b64`](early-detection-lab.zip.b64) 是整個資料夾的 zip（只少 dist/ 自己），轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 7.11 MB（7451761 bytes） |
| 還原後的 zip | 5.26 MB（5516237 bytes） |
| zip 的 SHA-256 | `a46bb43a860cc611da6b35a21280fe6a82f8843766effb16d345b78a99dfa1df` |
| 對應的內容 | tree `adf7e1630260aeaa32fa2974fff4beea93ef2e6d`（和這個檔案同一個 commit，不含 dist/） |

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
