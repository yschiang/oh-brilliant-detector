/* 由 tools/export_regime_results.js 產生，不要手改。key 是規則、種子、型態清單的指紋；對不起來，頁面就現場算 */
window.REGIME_RESULTS = { key: "194f212981ad9861", data: {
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
    "early": 207,
    "recall": 0.8625,
    "recallLo": 0.8131885436096844,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 8,
    "p10Lead": 9,
    "minLead": 3,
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
    "passFa": true,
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
    "early": 217,
    "recall": 0.9041666666666667,
    "recallLo": 0.8603070960253913,
    "maxRecall": 1,
    "neverEarly": 0,
    "p90Reset": 8,
    "p10Lead": 15,
    "minLead": 3,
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
    "passFa": true,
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
    "early": 201,
    "recall": 0.8375,
    "recallLo": 0.7855742813269524,
    "maxRecall": 0.9708333333333333,
    "neverEarly": 7,
    "p90Reset": 8,
    "p10Lead": 6,
    "minLead": 2,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 6.375,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "over": 11,
    "faClean": {
     "v": 6.375,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "caught": 239,
    "caughtRate": 0.9958333333333333,
    "early": 180,
    "recall": 0.75,
    "recallLo": 0.6915684460424208,
    "maxRecall": 0.8958333333333334,
    "neverEarly": 25,
    "p90Reset": 6,
    "p10Lead": "-Infinity",
    "minLead": "-Infinity",
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 13.125,
     "metric": "CPU",
     "name": "流量永久變一階，普通"
    },
    "over": 27,
    "faClean": {
     "v": 1.25,
     "metric": "Queue",
     "name": "忽上忽下，但有掉回來，刁鑽"
    },
    "passFa": false,
    "fails": [
     "M0",
     "M2"
    ],
    "pass": false,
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
    "early": 207,
    "recall": 0.8625,
    "recallLo": 0.8131885436096844,
    "maxRecall": 0.9916666666666667,
    "neverEarly": 2,
    "p90Reset": 8,
    "p10Lead": 9,
    "minLead": 2,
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
    "passFa": true,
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
    "early": 208,
    "recall": 0.8666666666666667,
    "recallLo": 0.8178332153308512,
    "maxRecall": 0.9875,
    "neverEarly": 3,
    "p90Reset": 8,
    "p10Lead": 11,
    "minLead": 3,
    "nJump": 48,
    "jumpOk": 48,
    "maxDetect": 10,
    "fa": {
     "v": 1.375,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "over": 0,
    "faClean": {
     "v": 1.375,
     "metric": "CPU",
     "name": "流量永久變一階，刁鑽"
    },
    "passFa": true,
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
    "caught": 232,
    "caughtRate": 0.9666666666666667,
    "early": 201,
    "recall": 0.8375,
    "recallLo": 0.7855742813269524,
    "maxRecall": 0.9833333333333333,
    "neverEarly": 4,
    "p90Reset": 17,
    "p10Lead": "-Infinity",
    "minLead": "-Infinity",
    "nJump": 48,
    "jumpOk": 40,
    "maxDetect": "Infinity",
    "fa": {
     "v": 103.125,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，刁鑽"
    },
    "over": 3,
    "faClean": {
     "v": 103.125,
     "metric": "Latency",
     "name": "一陣子變慢，自己好，刁鑽"
    },
    "passFa": false,
    "fails": [
     "M0",
     "M2",
     "M4"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M2"
    ],
    "pass": false,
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
    "passFa": false,
    "fails": [
     "M0",
     "M2"
    ],
    "pass": false,
    "notice": null
   }
  ]
 }
} };
