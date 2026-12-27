# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 2.46 MB（2581255 bytes） |
| 還原後的 zip | 1.82 MB（1910799 bytes） |
| zip 的 SHA-256 | `a281ff7f5ee3711cfea509c978b50b58f974cf7c64ed2820ca17d909babf4240` |
| 對應的內容 | tree `119506d7d3b49e7925839dbb6343e0d6f3a08899`（和這個檔案同一個 commit，不含 dist/） |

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
