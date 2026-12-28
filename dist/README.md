# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.65 MB（3823290 bytes） |
| 還原後的 zip | 2.70 MB（2830227 bytes） |
| zip 的 SHA-256 | `60beacdc91f3837c088146e855f5a1e311faee52452ca995fd103a8a8433ed2a` |
| 對應的內容 | tree `113cefd6bbb688a434d3d0f64dbc7fbcc68ecb3a`（和這個檔案同一個 commit，不含 dist/） |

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
