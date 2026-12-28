# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.31 MB（3467659 bytes） |
| 還原後的 zip | 2.45 MB（2566968 bytes） |
| zip 的 SHA-256 | `63db90e31c3e6f5b8e1255007915a9886bdcc856eb8ed9efb3effea172a62aa5` |
| 對應的內容 | tree `bf688ad839b200842892857073cac8495db7795d`（和這個檔案同一個 commit，不含 dist/） |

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
