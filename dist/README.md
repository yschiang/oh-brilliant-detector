# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.32 MB（3484972 bytes） |
| 還原後的 zip | 2.46 MB（2579783 bytes） |
| zip 的 SHA-256 | `5e7952ef98e6ca834044685dab5355880fb675960a721e7774c2747f59235655` |
| 對應的內容 | tree `bc3a745f86562b1d9513028e892afc1c60f185a0`（和這個檔案同一個 commit，不含 dist/） |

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
