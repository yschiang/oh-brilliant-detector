# Base64 版本

[`early-detection-lab.zip.b64`](early-detection-lab.zip.b64) 是整個資料夾的 zip（只少 dist/ 自己），轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 7.04 MB（7379526 bytes） |
| 還原後的 zip | 5.21 MB（5462766 bytes） |
| zip 的 SHA-256 | `99a77a0cd0d2e6166baabdfa8ed967644d01efd30dfa8b552bec5ce50524e15b` |
| 對應的內容 | tree `4d09fd19981cb7b6df78707b17afe17f2cb7483a`（和這個檔案同一個 commit，不含 dist/） |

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
