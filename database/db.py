"""
HSK Learn — Database Access Layer (SQLite3)
"""
import hashlib
import os
import sqlite3
from datetime import datetime, timedelta

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(DB_DIR, "hsk.db")
SCHEMA_PATH = os.path.join(DB_DIR, "schema.sql")


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    """Create tables from schema.sql and seed initial classroom/demo data if empty."""
    with get_connection() as conn:
        with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
            conn.executescript(f.read())

        now_iso = datetime.now().isoformat()
        today_str = datetime.now().strftime("%d/%m/%Y")

        # Seed Admin if missing
        admin = conn.execute(
            "SELECT id FROM users WHERE LOWER(username) = 'admin'"
        ).fetchone()
        if not admin:
            conn.execute(
                """
                INSERT INTO users (id, name, username, password_hash, role, avatar, created_at, last_login)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "u_admin",
                    "Giáo viên Quản trị",
                    "admin",
                    hash_password("admin123"),
                    "admin",
                    "👑",
                    "01/01/2025",
                    now_iso,
                ),
            )

        # Seed Demo Students if no student exists
        student_count = conn.execute(
            "SELECT COUNT(*) AS c FROM users WHERE role = 'student'"
        ).fetchone()["c"]
        if student_count == 0:
            demo_students = [
                ("u_demo_1", "Nguyễn Thu Hà", "ha_nguyen", "123", "🌸", "15/01/2025", 5, 4, 40, 36),
                ("u_demo_2", "Trần Minh Quân", "quan_tm", "123", "🐯", "18/01/2025", 12, 9, 90, 84),
                ("u_demo_3", "Lê Bảo Anh", "baoanh_le", "123", "🐼", "22/01/2025", 2, 2, 20, 18),
            ]
            today_iso_date = datetime.now().strftime("%Y-%m-%d")
            for uid, name, uname, pw, avatar, created, streak, q_cnt, q_tot, q_score in demo_students:
                conn.execute(
                    """
                    INSERT INTO users (id, name, username, password_hash, role, avatar, created_at, last_login)
                    VALUES (?, ?, ?, ?, 'student', ?, ?, ?)
                    """,
                    (uid, name, uname, hash_password(pw), avatar, created, now_iso),
                )
                conn.execute(
                    """
                    INSERT INTO user_stats (user_id, streak, last_study_date, total_quizzes, total_questions, total_score)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (uid, streak, today_iso_date, q_cnt, q_tot, q_score),
                )

            # Seed sample learned words for demo students (HSK 1 IDs 1..N)
            for i in range(1, 49):
                conn.execute(
                    "INSERT OR IGNORE INTO user_progress (user_id, word_key, status, updated_at) VALUES (?, ?, 'know', ?)",
                    ("u_demo_1", f"1-{i}", now_iso),
                )
            for i in range(1, 116):
                conn.execute(
                    "INSERT OR IGNORE INTO user_progress (user_id, word_key, status, updated_at) VALUES (?, ?, 'know', ?)",
                    ("u_demo_2", f"1-{i}", now_iso),
                )
            for i in range(1, 26):
                conn.execute(
                    "INSERT OR IGNORE INTO user_progress (user_id, word_key, status, updated_at) VALUES (?, ?, 'know', ?)",
                    ("u_demo_3", f"1-{i}", now_iso),
                )

        # Seed initial assignments if empty
        asgn_count = conn.execute("SELECT COUNT(*) AS c FROM assignments").fetchone()["c"]
        if asgn_count == 0:
            today_date = datetime.now().strftime("%Y-%m-%d")
            d7 = (datetime.now() + timedelta(days=7)).strftime("%Y-%m-%d")
            d5 = (datetime.now() + timedelta(days=5)).strftime("%Y-%m-%d")
            conn.executemany(
                """
                INSERT INTO assignments (id, title, type, level, target, deadline, description, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        "asgn_1",
                        "Học thuộc 20 từ vựng cơ bản HSK 1",
                        "learn_words",
                        "1",
                        20,
                        d7,
                        "Các em xem thẻ flashcard HSK 1 và ghi nhớ nghĩa tiếng Việt cùng pinyin nhé!",
                        today_date,
                    ),
                    (
                        "asgn_2",
                        "Hoàn thành 3 bài kiểm tra trắc nghiệm Quiz",
                        "quiz_score",
                        "all",
                        3,
                        d5,
                        "Làm trắc nghiệm để củng cố phản xạ nhận diện chữ Hán và phát âm.",
                        today_date,
                    ),
                ],
            )

        # Seed initial announcements if empty
        ann_count = conn.execute("SELECT COUNT(*) AS c FROM announcements").fetchone()["c"]
        if ann_count == 0:
            today_date = datetime.now().strftime("%Y-%m-%d")
            conn.executemany(
                """
                INSERT INTO announcements (id, title, tag, content, pinned, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        "ann_1",
                        "Chào mừng các bạn học viên đến với khóa học Tiếng Trung HSK!",
                        "🎉 Sự kiện",
                        "Chào mừng các em! Lớp học HSK của cô Phương Thảo đã mở trên web. Các em hãy học đều đặn mỗi ngày từ 15-20 phút và hoàn thành bài tập giao nhé!",
                        1,
                        today_date,
                    ),
                    (
                        "ann_2",
                        "Nhắc nhở ôn tập SRS đều đặn hàng ngày",
                        "🔔 Nhắc nhở",
                        'Mỗi ngày hãy bấm vào mục "Ôn tập SRS" để ôn lại các từ sắp quên theo thuật toán khoa học. Chúc các em học tốt!',
                        0,
                        today_date,
                    ),
                ],
            )
        conn.commit()


def serialize_user(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "username": row["username"],
        "role": row["role"],
        "avatar": row["avatar"],
        "createdAt": row["created_at"],
        "lastLogin": row["last_login"],
    }


def list_users() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, name, username, role, avatar, created_at, last_login FROM users ORDER BY CASE WHEN role='admin' THEN 0 ELSE 1 END, created_at ASC"
        ).fetchall()
        return [serialize_user(r) for r in rows]


def authenticate_user(username: str, password: str) -> dict | None:
    clean_user = username.strip().lower()
    pw_hash = hash_password(password)
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE LOWER(username) = ? AND password_hash = ?",
            (clean_user, pw_hash),
        ).fetchone()
        if not row:
            return None
        now_iso = datetime.now().isoformat()
        conn.execute("UPDATE users SET last_login = ? WHERE id = ?", (now_iso, row["id"]))
        conn.commit()
        user_dict = serialize_user(row)
        user_dict["lastLogin"] = now_iso
        return user_dict


def create_user(name: str, username: str, password: str, avatar: str = "🐼", role: str = "student") -> tuple[dict | None, str | None]:
    clean_user = username.strip().lower()
    clean_name = name.strip()
    if not clean_user or not clean_name or not password:
        return None, "Vui lòng điền đầy đủ thông tin!"

    with get_connection() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE LOWER(username) = ?", (clean_user,)
        ).fetchone()
        if existing:
            return None, "Tên đăng nhập này đã được sử dụng!"

        uid = f"u_{int(datetime.now().timestamp() * 1000)}"
        created_at = datetime.now().strftime("%d/%m/%Y")
        now_iso = datetime.now().isoformat()
        conn.execute(
            """
            INSERT INTO users (id, name, username, password_hash, role, avatar, created_at, last_login)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (uid, clean_name, clean_user, hash_password(password), role, avatar or "🐼", created_at, now_iso),
        )
        conn.execute(
            "INSERT INTO user_stats (user_id) VALUES (?)",
            (uid,),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, name, username, role, avatar, created_at, last_login FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
        return serialize_user(row), None


def delete_user(user_id: str) -> bool:
    if user_id == "u_admin":
        return False
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ? AND role != 'admin'", (user_id,))
        conn.commit()
        return cur.rowcount > 0


def get_user_learning_data(user_id: str) -> dict:
    with get_connection() as conn:
        prog_rows = conn.execute(
            "SELECT word_key, status FROM user_progress WHERE user_id = ?", (user_id,)
        ).fetchall()
        progress = {r["word_key"]: r["status"] for r in prog_rows}

        srs_rows = conn.execute(
            "SELECT word_key, interval_days, ease, next_review, reps FROM srs_queue WHERE user_id = ?",
            (user_id,),
        ).fetchall()
        srs_queue = [
            {
                "key": r["word_key"],
                "interval": r["interval_days"],
                "ease": r["ease"],
                "nextReview": r["next_review"],
                "reps": r["reps"],
            }
            for r in srs_rows
        ]

        stats_row = conn.execute(
            "SELECT streak, last_study_date, total_quizzes, total_questions, total_score FROM user_stats WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        if stats_row:
            stats = {
                "streak": stats_row["streak"],
                "lastStudyDate": stats_row["last_study_date"],
                "quizStats": {
                    "totalQuizzes": stats_row["total_quizzes"],
                    "totalQuestions": stats_row["total_questions"],
                    "totalScore": stats_row["total_score"],
                },
            }
        else:
            stats = {
                "streak": 0,
                "lastStudyDate": "",
                "quizStats": {"totalQuizzes": 0, "totalQuestions": 0, "totalScore": 0},
            }

        notif_rows = conn.execute(
            "SELECT notif_id FROM read_notifications WHERE user_id = ?", (user_id,)
        ).fetchall()
        read_notifs = [r["notif_id"] for r in notif_rows]

        return {
            "progress": progress,
            "srsQueue": srs_queue,
            "streak": stats["streak"],
            "lastStudyDate": stats["lastStudyDate"],
            "quizStats": stats["quizStats"],
            "readNotifs": read_notifs,
        }


def save_user_learning_data(user_id: str, progress: dict, srs_queue: list) -> None:
    now_iso = datetime.now().isoformat()
    with get_connection() as conn:
        conn.execute("DELETE FROM user_progress WHERE user_id = ?", (user_id,))
        for word_key, status in progress.items():
            if status in ("know", "again"):
                conn.execute(
                    "INSERT INTO user_progress (user_id, word_key, status, updated_at) VALUES (?, ?, ?, ?)",
                    (user_id, str(word_key), status, now_iso),
                )

        conn.execute("DELETE FROM srs_queue WHERE user_id = ?", (user_id,))
        for item in srs_queue:
            key = item.get("key")
            if not key:
                continue
            conn.execute(
                """
                INSERT INTO srs_queue (user_id, word_key, interval_days, ease, next_review, reps)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    str(key),
                    int(item.get("interval", 1)),
                    float(item.get("ease", 2.5)),
                    str(item.get("nextReview", now_iso)),
                    int(item.get("reps", 0)),
                ),
            )
        conn.commit()


def bump_user_streak(user_id: str) -> int:
    today = datetime.now().strftime("%Y-%m-%d")
    yesterday = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
    with get_connection() as conn:
        row = conn.execute(
            "SELECT streak, last_study_date FROM user_stats WHERE user_id = ?", (user_id,)
        ).fetchone()
        if not row:
            conn.execute(
                "INSERT INTO user_stats (user_id, streak, last_study_date) VALUES (?, 1, ?)",
                (user_id, today),
            )
            conn.commit()
            return 1
        if row["last_study_date"] == today:
            return row["streak"]
        new_streak = row["streak"] + 1 if row["last_study_date"] == yesterday else 1
        conn.execute(
            "UPDATE user_stats SET streak = ?, last_study_date = ? WHERE user_id = ?",
            (new_streak, today, user_id),
        )
        conn.commit()
        return new_streak


def record_user_quiz(user_id: str, score: int, total: int) -> dict:
    with get_connection() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO user_stats (user_id) VALUES (?)", (user_id,)
        )
        conn.execute(
            """
            UPDATE user_stats
            SET total_quizzes = total_quizzes + 1,
                total_questions = total_questions + ?,
                total_score = total_score + ?
            WHERE user_id = ?
            """,
            (int(total), int(score), user_id),
        )
        conn.commit()
        row = conn.execute(
            "SELECT total_quizzes, total_questions, total_score FROM user_stats WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        return {
            "totalQuizzes": row["total_quizzes"],
            "totalQuestions": row["total_questions"],
            "totalScore": row["total_score"],
        }


def reset_user_learning(user_id: str) -> None:
    with get_connection() as conn:
        conn.execute("DELETE FROM user_progress WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM srs_queue WHERE user_id = ?", (user_id,))
        conn.commit()


def list_assignments() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, title, type, level, target, deadline, description, created_at FROM assignments ORDER BY created_at DESC, id DESC"
        ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "type": r["type"],
                "level": r["level"],
                "target": r["target"],
                "deadline": r["deadline"],
                "desc": r["description"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]


def create_assignment(data: dict) -> dict:
    aid = data.get("id") or f"asgn_{int(datetime.now().timestamp() * 1000)}"
    created_at = data.get("createdAt") or datetime.now().strftime("%Y-%m-%d")
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO assignments (id, title, type, level, target, deadline, description, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                aid,
                data["title"],
                data.get("type", "learn_words"),
                str(data.get("level", "all")),
                int(data.get("target", 10)),
                data.get("deadline", created_at),
                data.get("desc", ""),
                created_at,
            ),
        )
        conn.commit()
    return {
        "id": aid,
        "title": data["title"],
        "type": data.get("type", "learn_words"),
        "level": str(data.get("level", "all")),
        "target": int(data.get("target", 10)),
        "deadline": data.get("deadline", created_at),
        "desc": data.get("desc", ""),
        "createdAt": created_at,
    }


def delete_assignment(aid: str) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM assignments WHERE id = ?", (aid,))
        conn.commit()
        return cur.rowcount > 0


def list_announcements() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, title, tag, content, pinned, created_at FROM announcements ORDER BY pinned DESC, created_at DESC, id DESC"
        ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "tag": r["tag"],
                "content": r["content"],
                "pinned": bool(r["pinned"]),
                "createdAt": r["created_at"],
            }
            for r in rows
        ]


def create_announcement(data: dict) -> dict:
    ann_id = data.get("id") or f"ann_{int(datetime.now().timestamp() * 1000)}"
    created_at = data.get("createdAt") or datetime.now().strftime("%Y-%m-%d")
    pinned = 1 if data.get("pinned") else 0
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO announcements (id, title, tag, content, pinned, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                ann_id,
                data["title"],
                data.get("tag", "🔔 Nhắc nhở"),
                data["content"],
                pinned,
                created_at,
            ),
        )
        conn.commit()
    return {
        "id": ann_id,
        "title": data["title"],
        "tag": data.get("tag", "🔔 Nhắc nhở"),
        "content": data["content"],
        "pinned": bool(pinned),
        "createdAt": created_at,
    }


def delete_announcement(ann_id: str) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM announcements WHERE id = ?", (ann_id,))
        conn.commit()
        return cur.rowcount > 0


def mark_notifications_read(user_id: str, notif_ids: list[str]) -> None:
    with get_connection() as conn:
        for nid in notif_ids:
            conn.execute(
                "INSERT OR IGNORE INTO read_notifications (user_id, notif_id) VALUES (?, ?)",
                (user_id, str(nid)),
            )
        conn.commit()
