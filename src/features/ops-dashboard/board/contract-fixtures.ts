// 前後端共同的資料格式範例，逐字取自施工契約；解析器測試與截圖台共用。名字與數字都是示意。
// 時間欄位在文件裡是 Timestamp，這裡放字串，用的人自己換。

export const OPS_LATEST: Record<string, unknown> = {
  "schemaVersion": 1,
  "generatedAt": "Timestamp",
  "asOf": "2026-12-24",
  "noshowSince": "2026-11-07",
  "users": {
    "totalUsers": 2140,
    "qaUsers": 4
  },
  "periods": {
    "d60": {
      "start": "2026-10-26",
      "end": "2026-12-24",
      "prevStart": "2026-08-27",
      "prevEnd": "2026-10-25",
      "complete": true,
      "prevComplete": true,
      "kpi": {
        "activeUsers": {
          "cur": 1105,
          "prev": null
        },
        "newUsers": {
          "cur": 160,
          "prev": 142
        },
        "eventsHeld": {
          "cur": 96,
          "prev": 88
        },
        "registrations": {
          "cur": 1240,
          "prev": 1105
        },
        "attend": {
          "completed": 910,
          "counted": 1020,
          "countedEvents": 74,
          "prevCompleted": 0,
          "prevCounted": 0,
          "prevCountedEvents": 0
        }
      },
      "topEvents": [
        {
          "docId": "evt_example_1",
          "title": "範例活動",
          "dateKey": "2026-12-24",
          "occupied": 14,
          "max": 14
        }
      ],
      "topHosts": [
        {
          "uid": "host_example_1",
          "name": "範例主辦",
          "events": 12,
          "registrations": 160
        }
      ],
      "insights": {
        "newcomer": {
          "matured": 148,
          "first": 96,
          "second": 52
        },
        "hosts": {
          "matured": 24,
          "again": 15
        },
        "supply": {
          "cells": 9,
          "short": [
            {
              "sport": "football",
              "region": "北部",
              "slot": "wd.night",
              "events": 12,
              "waiting": 23
            },
            {
              "sport": "badminton",
              "region": "",
              "slot": "we.am",
              "events": 8,
              "waiting": -1
            }
          ],
          "loose": [
            {
              "sport": "basketball",
              "region": "東部&外島",
              "slot": "we.pm",
              "events": 6,
              "fillPct": 31
            }
          ]
        },
        "capacity": {
          "capped": 80,
          "full": 34,
          "waited": 64,
          "promoted": 41
        },
        "cancel": {
          "buckets": [
            40,
            22,
            18,
            -1
          ],
          "refilledPct": 61
        }
      }
    },
    "all": {
      "start": "2026-02-26",
      "end": "2026-12-24",
      "prevStart": "",
      "prevEnd": "",
      "complete": true,
      "prevComplete": false,
      "kpi": {
        "activeUsers": {
          "cur": null,
          "prev": null
        },
        "joined": {
          "cur": 980,
          "prev": null
        },
        "newUsers": {
          "cur": 1903,
          "prev": null
        },
        "eventsHeld": {
          "cur": 412,
          "prev": null
        },
        "registrations": {
          "cur": 5230,
          "prev": null
        },
        "attend": {
          "completed": 1010,
          "counted": 1130,
          "countedEvents": 82,
          "prevCompleted": 0,
          "prevCounted": 0,
          "prevCountedEvents": 0
        }
      },
      "topEvents": [
        {
          "docId": "evt_example_1",
          "title": "範例活動",
          "dateKey": "2026-12-24",
          "occupied": 14,
          "max": 14
        }
      ],
      "topHosts": [
        {
          "uid": "host_example_1",
          "name": "範例主辦",
          "events": 40,
          "registrations": 512
        }
      ],
      "insights": {
        "newcomer": null,
        "hosts": {
          "matured": 61,
          "again": 33
        },
        "supply": {
          "cells": 0,
          "short": [],
          "loose": []
        },
        "capacity": {
          "capped": 350,
          "full": 121,
          "waited": 240,
          "promoted": 150
        },
        "cancel": {
          "buckets": [
            180,
            96,
            70,
            12
          ],
          "refilledPct": null
        }
      },
      "trend": {
        "unit": "month",
        "points": [
          {
            "d": "2026-02-26",
            "end": "2026-02-28",
            "newUsers": 12,
            "eventsHeld": 2,
            "registrations": 18,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 11
          },
          {
            "d": "2026-03-01",
            "end": "2026-03-31",
            "newUsers": 140,
            "eventsHeld": 21,
            "registrations": 260,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 120
          },
          {
            "d": "2026-04-01",
            "end": "2026-04-30",
            "newUsers": 188,
            "eventsHeld": 33,
            "registrations": 410,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 171
          },
          {
            "d": "2026-05-01",
            "end": "2026-05-31",
            "newUsers": 201,
            "eventsHeld": 40,
            "registrations": 498,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 205
          },
          {
            "d": "2026-06-01",
            "end": "2026-06-30",
            "newUsers": 195,
            "eventsHeld": 41,
            "registrations": 505,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 211
          },
          {
            "d": "2026-07-01",
            "end": "2026-07-31",
            "newUsers": 230,
            "eventsHeld": 44,
            "registrations": 560,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 240
          },
          {
            "d": "2026-08-01",
            "end": "2026-08-31",
            "newUsers": 212,
            "eventsHeld": 45,
            "registrations": 571,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 244
          },
          {
            "d": "2026-09-01",
            "end": "2026-09-30",
            "newUsers": 190,
            "eventsHeld": 43,
            "registrations": 552,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 239
          },
          {
            "d": "2026-10-01",
            "end": "2026-10-31",
            "newUsers": 205,
            "eventsHeld": 47,
            "registrations": 616,
            "completed": 0,
            "counted": 0,
            "countedEvents": 0,
            "joined": 258
          },
          {
            "d": "2026-11-01",
            "end": "2026-11-30",
            "newUsers": 188,
            "eventsHeld": 51,
            "registrations": 655,
            "completed": 480,
            "counted": 540,
            "countedEvents": 38,
            "joined": 281
          },
          {
            "d": "2026-12-01",
            "end": "2026-12-24",
            "newUsers": 142,
            "eventsHeld": 45,
            "registrations": 585,
            "completed": 530,
            "counted": 590,
            "countedEvents": 44,
            "joined": 262
          }
        ]
      }
    }
  },
  "trend": {
    "daily": [
      {
        "d": "2026-12-24",
        "active7": 310,
        "active30": 820,
        "newUsers": 6,
        "eventsHeld": 1,
        "registrations": 14,
        "completed": 12,
        "counted": 14,
        "countedEvents": 1
      }
    ],
    "monthly": [
      {
        "m": "2026-12",
        "active30": 820,
        "newUsers": 142,
        "eventsHeld": 45,
        "registrations": 585,
        "completed": 530,
        "counted": 590,
        "countedEvents": 44
      }
    ]
  },
  "upcomingLowFill": [],
  "upcomingLowFillOverflow": 0,
  "attention": [],
  "cost": {
    "month": "2026-12",
    "currency": "TWD",
    "monthToDate": 5200,
    "projected": 6700,
    "prevMonthTotal": 6900,
    "sourceDateKey": "2026-12-25"
  },
  "lineQuota": null,
  "integrity": {
    "lastReconcileAt": "Timestamp",
    "lastMismatchDays": []
  },
  "webPush": {
    "android": 120,
    "desktop": 60,
    "ios_pwa": 25,
    "other": 3,
    "total": 208
  }
};

export const OPS_NOSHOW: Record<string, unknown> = {
  "schemaVersion": 1,
  "generatedAt": "Timestamp",
  "asOf": "2026-12-24",
  "periods": {
    "d60": {
      "noShow": 38,
      "counted": 1020,
      "countedEvents": 74,
      "prevNoShow": 0,
      "prevCounted": 0,
      "prevCountedEvents": 0
    },
    "all": {
      "noShow": 41,
      "counted": 1130,
      "countedEvents": 82,
      "prevNoShow": 0,
      "prevCounted": 0,
      "prevCountedEvents": 0,
      "trend": {
        "unit": "month",
        "points": [
          {
            "d": "2026-11-01",
            "end": "2026-11-30",
            "noShow": 20,
            "counted": 540,
            "countedEvents": 38
          },
          {
            "d": "2026-12-01",
            "end": "2026-12-24",
            "noShow": 21,
            "counted": 590,
            "countedEvents": 44
          }
        ]
      }
    }
  },
  "trend": {
    "daily": [
      {
        "d": "2026-12-24",
        "noShow": 1,
        "counted": 14,
        "countedEvents": 1
      }
    ],
    "monthly": [
      {
        "m": "2026-12",
        "noShow": 21,
        "counted": 590,
        "countedEvents": 44
      }
    ]
  },
  "attention": []
};

export const USAGE_30D: Record<string, unknown> = {
  "days": 30,
  "asOf": "2027-01-22",
  "start": "2026-12-24",
  "end": "2027-01-22",
  "totalsOnly": false,
  "curDays": 30,
  "prevDays": 0,
  "cur": {
    "s": {
      "web": {
        "member": {
          "visit": 820,
          "dev_day": 610
        },
        "guest": {
          "visit": 190,
          "dev_day": 170
        }
      },
      "line": {
        "member": {
          "visit": 2400,
          "dev_day": 1500
        },
        "unknown": {
          "visit": -1
        }
      }
    },
    "p": {
      "web": {
        "visit": 1010,
        "dev_day": 780
      },
      "line": {
        "visit": 2403,
        "dev_day": 1500
      }
    },
    "all": {
      "visit": 3413,
      "dev_day": 2280
    },
    "t": {
      "_batches": 4100,
      "ac_web_push_on_ok": 41,
      "ac_web_push_off_ok": 9,
      "tb_comment": 12,
      "tb_event": 7,
      "tb_team": -1
    }
  },
  "prev": {
    "s": {},
    "p": {},
    "all": {},
    "t": {}
  },
  "series": [
    {
      "d": "2026-12-24",
      "m": {
        "dev_day": 88,
        "visit": 130,
        "dev_new": 60,
        "page_views": 540,
        "signup_view": 40,
        "signup_ok": 9,
        "login_start": 20,
        "login_ok": 17,
        "create_event_ok": 2,
        "checkin_ok": 6,
        "actions": 210,
        "action_errors": 3
      }
    },
    {
      "d": "2026-12-25",
      "m": null
    }
  ],
  "staff": {
    "ac_adjust_exp_ok": -1
  },
  "push": {
    "web": {
      "sent": 1260,
      "accepted": 1204
    },
    "iosApp": {
      "sent": 90,
      "accepted": 88
    }
  },
  "computedAt": "Timestamp"
};

export const USAGE_ALL: Record<string, unknown> = {
  "days": 30,
  "asOf": "2027-01-22",
  "start": "2026-12-24",
  "end": "2027-01-22",
  "totalsOnly": false,
  "curDays": 29,
  "prevDays": 0,
  "cur": {
    "s": {},
    "p": {},
    "all": {
      "visit": 3413
    },
    "t": {
      "_batches": 4100
    }
  },
  "prev": {
    "s": {},
    "p": {},
    "all": {},
    "t": {}
  },
  "series": [
    {
      "d": "2026-12-24",
      "m": null
    }
  ],
  "push": null,
  "computedAt": "Timestamp"
};

export const USAGE_HEALTH: Record<string, unknown> = {
  "lastRunAt": "Timestamp",
  "lastDate": "2027-01-22",
  "yesterday": {
    "batches": 140,
    "dropped": 0,
    "unknown": 0,
    "bad": 0
  },
  "recentBatches": [
    {
      "d": "2027-01-22",
      "n": 140
    }
  ],
  "windows": [
    "7d",
    "28d",
    "30d",
    "60d",
    "90d",
    "all"
  ],
  "devices": {
    "web": {
      "android": 120,
      "desktop": 60,
      "ios_pwa": 25,
      "other": 3
    },
    "iosApp": 48
  }
};

export const OPS_RANGE: Record<string, unknown> = {
  "v": 1,
  "page": "ops",
  "asOf": "2026-12-24",
  "requested": {
    "start": "2026-12-20",
    "end": "2026-12-21"
  },
  "clamped": false,
  "block": {
    "start": "2026-12-20",
    "end": "2026-12-21",
    "prevStart": "2026-12-18",
    "prevEnd": "2026-12-19",
    "complete": true,
    "prevComplete": true,
    "kpi": {
      "activeUsers": {
        "cur": null,
        "prev": null
      },
      "joined": {
        "cur": 38,
        "prev": -1
      },
      "newUsers": {
        "cur": 9,
        "prev": 12
      },
      "eventsHeld": {
        "cur": 4,
        "prev": 1
      },
      "registrations": {
        "cur": 52,
        "prev": 6
      },
      "attend": {
        "completed": 40,
        "counted": 47,
        "countedEvents": 4,
        "prevCompleted": 4,
        "prevCounted": 6,
        "prevCountedEvents": 1
      }
    },
    "topEvents": [
      {
        "docId": "evt_example_1",
        "title": "範例活動",
        "dateKey": "2026-12-20",
        "occupied": 14,
        "max": 14
      }
    ],
    "topHosts": [
      {
        "uid": "host_example_1",
        "name": "範例主辦",
        "events": 2,
        "registrations": 27
      }
    ],
    "insights": {
      "newcomer": {
        "matured": 11,
        "first": 6,
        "second": -1
      },
      "hosts": {
        "matured": 0,
        "again": 0
      },
      "supply": {
        "cells": 0,
        "short": [],
        "loose": []
      },
      "capacity": {
        "capped": 4,
        "full": 1,
        "waited": -1,
        "promoted": 0
      },
      "cancel": {
        "buckets": [
          -1,
          0,
          5,
          0
        ],
        "refilledPct": null
      }
    },
    "trend": {
      "unit": "day",
      "points": [
        {
          "d": "2026-12-20",
          "end": "2026-12-20",
          "newUsers": 5,
          "eventsHeld": 3,
          "registrations": 40,
          "completed": 31,
          "counted": 36,
          "countedEvents": 3,
          "joined": 33
        },
        {
          "d": "2026-12-21",
          "end": "2026-12-21",
          "newUsers": 4,
          "eventsHeld": 1,
          "registrations": 12,
          "completed": 9,
          "counted": 11,
          "countedEvents": 1,
          "joined": 10
        }
      ]
    }
  },
  "noshow": {
    "noShow": 3,
    "counted": 47,
    "countedEvents": 4,
    "prevNoShow": 1,
    "prevCounted": 6,
    "prevCountedEvents": 1,
    "trend": {
      "unit": "day",
      "points": [
        {
          "d": "2026-12-20",
          "end": "2026-12-20",
          "noShow": 2,
          "counted": 36,
          "countedEvents": 3
        },
        {
          "d": "2026-12-21",
          "end": "2026-12-21",
          "noShow": 1,
          "counted": 11,
          "countedEvents": 1
        }
      ]
    }
  }
};

export const USAGE_RANGE: Record<string, unknown> = {
  "v": 1,
  "page": "usage",
  "asOf": "2027-01-22",
  "requested": {
    "start": "2027-01-20",
    "end": "2027-01-21"
  },
  "clamped": false,
  "window": {
    "days": 2,
    "asOf": "2027-01-21",
    "start": "2027-01-20",
    "end": "2027-01-21",
    "totalsOnly": true,
    "curDays": 2,
    "prevDays": 2,
    "cur": {
      "s": {},
      "p": {},
      "all": {
        "visit": 260,
        "dev_day": 175
      },
      "t": {
        "_batches": 280,
        "tb_comment": -1
      }
    },
    "prev": {
      "s": {},
      "p": {},
      "all": {
        "visit": 240,
        "dev_day": 160
      },
      "t": {
        "_batches": 250
      }
    },
    "series": [
      {
        "d": "2027-01-20",
        "m": {
          "dev_day": 90,
          "visit": 135,
          "dev_new": 7,
          "page_views": 520,
          "signup_view": 38,
          "signup_ok": 8,
          "login_start": 12,
          "login_ok": 11,
          "create_event_ok": 1,
          "checkin_ok": 5,
          "actions": 200,
          "action_errors": 2
        }
      },
      {
        "d": "2027-01-21",
        "m": {
          "dev_day": 85,
          "visit": 125,
          "dev_new": 6,
          "page_views": 480,
          "signup_view": 30,
          "signup_ok": 7,
          "login_start": 10,
          "login_ok": 9,
          "create_event_ok": 1,
          "checkin_ok": 4,
          "actions": 190,
          "action_errors": 1
        }
      }
    ],
    "push": {
      "web": {
        "sent": 84,
        "accepted": 80
      },
      "iosApp": {
        "sent": -1,
        "accepted": -1
      }
    }
  }
};
