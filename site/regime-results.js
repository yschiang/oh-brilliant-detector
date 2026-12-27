/* 由 tools/export_regime_results.js 產生，不要手改。key 是規則、種子、型態清單的指紋；對不起來，頁面就現場算 */
window.REGIME_RESULTS = { key: "54499f90ba3228b7", data: {
 "counts": {
  "queue_steady": 60,
  "queue_zigzag": 40,
  "memory": 40,
  "cpu": 40,
  "latency": 60
 },
 "rows": {
  "merged": [
   {
    "regime": "base",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 201,
    "recall": 0.8375,
    "recallLo": 0.7855742813269524,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 24,
    "p10Lead": 5,
    "minLead": -5,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 1,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "over": 0,
    "faClean": {
     "v": 1,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.25,
      "metric": "Queue",
      "name": "忽上忽下，但有掉回來，好抓"
     }
    }
   },
   {
    "regime": "level085",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 204,
    "recall": 0.85,
    "recallLo": 0.7993295067318532,
    "maxRecall": 1,
    "neverEarly": 0,
    "p90Reset": 25,
    "p10Lead": 6,
    "minLead": -1,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 0.875,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "over": 0,
    "faClean": {
     "v": 0.875,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.5,
      "metric": "Queue",
      "name": "忽上忽下，但有掉回來，好抓"
     }
    }
   },
   {
    "regime": "level115",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 200,
    "recall": 0.8333333333333334,
    "recallLo": 0.7810105949835986,
    "maxRecall": 0.9708333333333333,
    "neverEarly": 7,
    "p90Reset": 21,
    "p10Lead": 4,
    "minLead": -28,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 5.875,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "over": 11,
    "faClean": {
     "v": 4.25,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.125,
      "metric": "Queue",
      "name": "忽上忽下，但有掉回來，好抓"
     }
    }
   },
   {
    "regime": "level130",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 186,
    "recall": 0.775,
    "recallLo": 0.7180751243867866,
    "maxRecall": 0.8958333333333334,
    "neverEarly": 25,
    "p90Reset": 16,
    "p10Lead": -2,
    "minLead": -71,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 10.625,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "over": 27,
    "faClean": {
     "v": 1.25,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.2,
      "metric": "Queue",
      "name": "Queue 忽上忽下（事故題的空檔）"
     }
    }
   },
   {
    "regime": "flat",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 201,
    "recall": 0.8375,
    "recallLo": 0.7855742813269524,
    "maxRecall": 0.9916666666666667,
    "neverEarly": 2,
    "p90Reset": 25,
    "p10Lead": 4,
    "minLead": -2,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 0.875,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "over": 0,
    "faClean": {
     "v": 0.875,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.25,
      "metric": "Queue",
      "name": "忽上忽下，但有掉回來，好抓"
     }
    }
   },
   {
    "regime": "weekend",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 201,
    "recall": 0.8375,
    "recallLo": 0.7855742813269524,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 23,
    "p10Lead": 5,
    "minLead": -4,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 1.125,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "over": 0,
    "faClean": {
     "v": 1.125,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 12.25,
      "metric": "Queue",
      "name": "忽上忽下，但有掉回來，好抓"
     }
    }
   },
   {
    "regime": "noisy",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 202,
    "recall": 0.8416666666666667,
    "recallLo": 0.7901484413732998,
    "maxRecall": 0.9833333333333333,
    "neverEarly": 4,
    "p90Reset": 21,
    "p10Lead": 4,
    "minLead": -6,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 14.25,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，刁鑽"
    },
    "over": 3,
    "faClean": {
     "v": 14.25,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，刁鑽"
    },
    "fails": [],
    "pass": true,
    "notice": {
     "n": 100,
     "early": 100,
     "rate": 1,
     "worst": {
      "v": 13.350000000000001,
      "metric": "Queue",
      "name": "Queue 忽上忽下（事故題的空檔）"
     }
    }
   }
  ],
  "baseline": [
   {
    "regime": "base",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 152,
    "recall": 0.6333333333333333,
    "recallLo": 0.5707103822443108,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 0,
    "p10Lead": -5,
    "minLead": -101,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 5.125,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "over": 0,
    "faClean": {
     "v": 5.125,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "level085",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 147,
    "recall": 0.6125,
    "recallLo": 0.5495526984044542,
    "maxRecall": 1,
    "neverEarly": 0,
    "p90Reset": 0,
    "p10Lead": -7,
    "minLead": -86,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 2.55,
     "metric": "Latency",
     "name": "Latency 慢慢飄（事故題的空檔）"
    },
    "over": 0,
    "faClean": {
     "v": 2.55,
     "metric": "Latency",
     "name": "Latency 慢慢飄（事故題的空檔）"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "level115",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 155,
    "recall": 0.6458333333333334,
    "recallLo": 0.5834621432087763,
    "maxRecall": 0.9708333333333333,
    "neverEarly": 7,
    "p90Reset": 0,
    "p10Lead": -7,
    "minLead": -163,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 12.5,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "over": 11,
    "faClean": {
     "v": 5.875,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "level130",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 143,
    "recall": 0.5958333333333333,
    "recallLo": 0.5327101180756955,
    "maxRecall": 0.8958333333333334,
    "neverEarly": 25,
    "p90Reset": 0,
    "p10Lead": -12,
    "minLead": -344,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 12.25,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "over": 27,
    "faClean": {
     "v": 6,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "flat",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 148,
    "recall": 0.6166666666666667,
    "recallLo": 0.5537748577951055,
    "maxRecall": 0.9916666666666667,
    "neverEarly": 2,
    "p90Reset": 0,
    "p10Lead": -7,
    "minLead": -92,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 5.75,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "over": 0,
    "faClean": {
     "v": 5.75,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "weekend",
    "n": 240,
    "caught": 240,
    "caughtRate": 1,
    "early": 151,
    "recall": 0.6291666666666667,
    "recallLo": 0.5664694075732354,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 0,
    "p10Lead": -5,
    "minLead": -101,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 3.875,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "over": 0,
    "faClean": {
     "v": 3.875,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，普通"
    },
    "fails": [],
    "pass": true,
    "notice": null
   },
   {
    "regime": "noisy",
    "n": 240,
    "caught": 224,
    "caughtRate": 0.9333333333333333,
    "early": 116,
    "recall": 0.48333333333333334,
    "recallLo": 0.4208717888123311,
    "maxRecall": 0.9833333333333333,
    "neverEarly": 4,
    "p90Reset": 0,
    "p10Lead": "-Infinity",
    "minLead": "-Infinity",
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 5,
    "fa": {
     "v": 14.625,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "over": 3,
    "faClean": {
     "v": 14.2,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "fails": [
     "M0"
    ],
    "pass": false,
    "notice": null
   }
  ]
 }
} };
