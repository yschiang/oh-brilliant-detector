# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 2.62 MB（2743138 bytes） |
| 還原後的 zip | 1.94 MB（2030633 bytes） |
| zip 的 SHA-256 | `42369256b1ce901b0549feda33ed41ea41e86167c7c48a5eb75fee27d498ff7f` |
| 對應的內容 | tree `976cb5e91616fd1f83da5c493a6359f194f0173c`（和這個檔案同一個 commit，不含 dist/） |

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
