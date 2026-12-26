/* 由 tools/export_search_results.js 產生，不要手改。M1–M5 和評量報告同一套編號；M5 是最慢一成的提早分鐘數，負的是晚。 */
window.SEARCH = {
 "totals": {
  "evaluated": 16654,
  "seconds": 154.1
 },
 "metrics": [
  {
   "id": "memory",
   "name": "Memory",
   "space": 20,
   "evaluated": 20,
   "feasible": 16,
   "seconds": 5.7,
   "datasets": {
    "tuning": 132,
    "acceptance": 132
   },
   "verdict": "yes",
   "conflict": [],
   "chosen": {
    "rules": [
     "比平常 1.05 倍、撐 30 分"
    ],
    "tuning": {
     "M1": [
      144,
      144
     ],
     "M2": 0.3,
     "M3": 4,
     "M4": null,
     "M5": 245,
     "fails": []
    },
    "acceptance": {
     "M1": [
      144,
      144
     ],
     "M2": 0.25,
     "M3": 4,
     "M4": null,
     "M5": 230,
     "fails": []
    }
   },
   "hand": {
    "rules": [
     "比平常 1.1 倍、撐 45 分"
    ],
    "tuning": {
     "M1": [
      144,
      144
     ],
     "M2": 0,
     "M3": 4,
     "M4": null,
     "M5": 208,
     "fails": []
    },
    "acceptance": {
     "M1": [
      144,
      144
     ],
     "M2": 0,
     "M3": 4,
     "M4": null,
     "M5": 193,
     "fails": []
    }
   }
  },
  {
   "id": "latency",
   "name": "Latency",
   "space": 108,
   "evaluated": 108,
   "feasible": 2,
   "seconds": 54.4,
   "datasets": {
    "tuning": 204,
    "acceptance": 204
   },
   "verdict": "barely",
   "conflict": [],
   "chosen": {
    "rules": [
     "比平常 1.35 倍、撐 2 分、排除 60 分內瞬跳 1.7 倍"
    ],
    "tuning": {
     "M1": [
      276,
      276
     ],
     "M2": 0.83,
     "M3": 2,
     "M4": 10,
     "M5": 10,
     "fails": []
    },
    "acceptance": {
     "M1": [
      275,
      276
     ],
     "M2": 0.33,
     "M3": 2,
     "M4": 10,
     "M5": 9,
     "fails": [
      "M1"
     ]
    }
   },
   "hand": {
    "rules": [
     "比平常 1.35 倍、撐 2 分、排除 30 分內瞬跳 1.7 倍"
    ],
    "tuning": {
     "M1": [
      276,
      276
     ],
     "M2": 0.83,
     "M3": 2,
     "M4": 10,
     "M5": 10,
     "fails": []
    },
    "acceptance": {
     "M1": [
      276,
      276
     ],
     "M2": 0.33,
     "M3": 2,
     "M4": 10,
     "M5": 9,
     "fails": []
    }
   }
  },
  {
   "id": "cpu",
   "name": "CPU",
   "space": 252,
   "evaluated": 252,
   "feasible": 0,
   "seconds": 55.5,
   "datasets": {
    "tuning": 204,
    "acceptance": 204
   },
   "verdict": "no",
   "conflict": [
    [
     "M2",
     "M3"
    ]
   ],
   "chosen": {
    "rules": [
     "比平常 1.2 倍、撐 30 分"
    ],
    "tuning": {
     "M1": [
      144,
      144
     ],
     "M2": 12.08,
     "M3": 8,
     "M4": null,
     "M5": 485,
     "fails": [
      "M2"
     ]
    },
    "acceptance": {
     "M1": [
      144,
      144
     ],
     "M2": 10.5,
     "M3": 8,
     "M4": null,
     "M5": 452,
     "fails": [
      "M2"
     ]
    }
   },
   "hand": {
    "rules": [
     "比平常 1.15 倍、撐 30 分、至少亮 1440 分"
    ],
    "tuning": {
     "M1": [
      144,
      144
     ],
     "M2": 1,
     "M3": 1449,
     "M4": null,
     "M5": 488,
     "fails": [
      "M3"
     ]
    },
    "acceptance": {
     "M1": [
      144,
      144
     ],
     "M2": 1,
     "M3": 1449,
     "M4": null,
     "M5": 453,
     "fails": [
      "M3"
     ]
    }
   }
  },
  {
   "id": "queue",
   "name": "Queue",
   "space": 16274,
   "evaluated": 16274,
   "feasible": 0,
   "seconds": 38.5,
   "datasets": {
    "tuning": 300,
    "acceptance": 300
   },
   "verdict": "no",
   "conflict": [
    [
     "M1",
     "M2"
    ]
   ],
   "chosen": {
    "rules": [
     "比平常 3 倍、撐 90 分",
     "看谷底 60 分抬高 800、撐 10 分"
    ],
    "tuning": {
     "M1": [
      276,
      348
     ],
     "M2": 0.67,
     "M3": 0,
     "M4": null,
     "M5": -10,
     "fails": [
      "M1"
     ]
    },
    "acceptance": {
     "M1": [
      276,
      348
     ],
     "M2": 0.67,
     "M3": 0,
     "M4": null,
     "M5": -10,
     "fails": [
      "M1"
     ]
    }
   },
   "hand": {
    "rules": [
     "比平常 1.5 倍、撐 45 分",
     "看走勢 每小時漲 2400、撐 10 分",
     "看谷底 90 分抬高 400、撐 10 分"
    ],
    "tuning": {
     "M1": [
      348,
      348
     ],
     "M2": 12.08,
     "M3": 1,
     "M4": null,
     "M5": 35,
     "fails": [
      "M2"
     ]
    },
    "acceptance": {
     "M1": [
      348,
      348
     ],
     "M2": 11.92,
     "M3": 1,
     "M4": null,
     "M5": 33,
     "fails": [
      "M2"
     ]
    }
   }
  }
 ],
 "probes": {
  "queue": {
   "space": 101009,
   "evaluated": 101009,
   "feasible": 2079,
   "seconds": 53,
   "datasets": {
    "tuning": 300,
    "acceptance": 300
   },
   "verdict": "barely",
   "conflict": [],
   "chosen": {
    "rules": [
     "固定門檻 4600"
    ],
    "tuning": {
     "M1": [
      348,
      348
     ],
     "M2": 0,
     "M3": 0,
     "M4": null,
     "M5": 4,
     "fails": []
    },
    "acceptance": {
     "M1": [
      348,
      348
     ],
     "M2": 0,
     "M3": 0,
     "M4": null,
     "M5": 4,
     "fails": []
    }
   },
   "needsStatic": true
  },
  "cpu": {
   "space": 9456,
   "evaluated": 9456,
   "feasible": 0,
   "seconds": 52,
   "datasets": {
    "tuning": 204,
    "acceptance": 204
   },
   "verdict": "no",
   "conflict": [
    [
     "M1",
     "M2"
    ]
   ],
   "chosen": {
    "rules": [
     "固定門檻 84、撐 20 分",
     "比平常 1.4 倍、撐 480 分"
    ],
    "tuning": {
     "M1": [
      142,
      144
     ],
     "M2": 1,
     "M3": 7,
     "M4": null,
     "M5": 45,
     "fails": [
      "M1"
     ]
    },
    "acceptance": {
     "M1": [
      143,
      144
     ],
     "M2": 1,
     "M3": 7,
     "M4": null,
     "M5": 58,
     "fails": [
      "M1"
     ]
    }
   },
   "needsStatic": false
  }
 }
};
