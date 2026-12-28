# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.51 MB（3678781 bytes） |
| 還原後的 zip | 2.60 MB（2723253 bytes） |
| zip 的 SHA-256 | `1cf7bab209fcde272e5b2cb3e4586cf422cbd91d52db86f65716d166d1014c10` |
| 對應的內容 | tree `accd818c06d8dbb09199e23fd00c0d637bf1222c`（和這個檔案同一個 commit，不含 dist/） |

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
