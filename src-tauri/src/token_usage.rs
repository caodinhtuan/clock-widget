use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, Metadata},
    io::{self, BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Day {
    start_ms: i64,
    end_ms: i64,
}

impl Day {
    fn contains(self, timestamp: OffsetDateTime) -> bool {
        let millis = timestamp.unix_timestamp_nanos().div_euclid(1_000_000);
        (i128::from(self.start_ms)..i128::from(self.end_ms)).contains(&millis)
    }

    fn may_include(self, modified: Option<SystemTime>, lookback_ms: i64) -> bool {
        modified
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .is_none_or(|time| {
                time.as_millis() >= self.start_ms.saturating_sub(lookback_ms).max(0) as u128
            })
    }
}

#[derive(Clone, Copy)]
enum Provider {
    Codex,
    Claude,
}

#[derive(Default)]
struct Log {
    offset: u64,
    stamp: Option<Stamp>,
    total: u64,
    codex_previous: Option<u64>,
    claude_messages: HashMap<String, u64>,
    details: Details,
}

#[derive(Clone)]
struct Reading<T> {
    timestamp: OffsetDateTime,
    value: T,
}

impl<T> Reading<T> {
    fn update(slot: &mut Option<Self>, timestamp: OffsetDateTime, value: T) {
        if slot
            .as_ref()
            .is_none_or(|current| timestamp >= current.timestamp)
        {
            *slot = Some(Self { timestamp, value });
        }
    }
}

#[derive(Default)]
struct Details {
    model: Option<Reading<String>>,
    five_hour: Option<Reading<Limit>>,
    weekly: Option<Reading<Limit>>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Limit {
    used_percent: Option<f64>,
    resets_at: Option<i64>,
    reached: bool,
}

impl Details {
    fn model(&mut self, timestamp: OffsetDateTime, model: &Value) {
        if let Some(model) = model
            .as_str()
            .filter(|name| !name.is_empty() && name.len() <= 128 && !name.starts_with('<'))
        {
            Reading::update(&mut self.model, timestamp, model.to_owned());
        }
    }

    fn limit(&mut self, timestamp: OffsetDateTime, minutes: u64, limit: Limit) {
        let slot = match minutes {
            300 => &mut self.five_hour,
            10_080 => &mut self.weekly,
            _ => return,
        };
        Reading::update(slot, timestamp, limit);
    }
}

#[derive(PartialEq, Eq)]
struct Stamp {
    modified: Option<SystemTime>,
    len: u64,
    #[cfg(unix)]
    identity: (u64, u64),
    #[cfg(not(unix))]
    identity: Option<SystemTime>,
}

impl From<&Metadata> for Stamp {
    fn from(metadata: &Metadata) -> Self {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Self {
            modified: metadata.modified().ok(),
            len: metadata.len(),
            #[cfg(unix)]
            identity: (metadata.dev(), metadata.ino()),
            #[cfg(not(unix))]
            identity: metadata.created().ok(),
        }
    }
}

impl Log {
    fn read(&mut self, path: &Path, provider: Provider, day: Day, stamp: Stamp) -> io::Result<()> {
        if self.stamp.as_ref() == Some(&stamp) && stamp.modified.is_some() {
            return Ok(());
        }

        let mut reader = BufReader::new(File::open(path)?);
        if self.stamp.as_ref().is_some_and(|previous| {
            previous.identity != stamp.identity || stamp.len <= previous.len
        }) {
            *self = Self::default();
        }
        reader.seek(SeekFrom::Start(self.offset))?;

        let include_usage = day.may_include(stamp.modified, 0);
        let mut line = Vec::new();
        loop {
            line.clear();
            if reader.read_until(b'\n', &mut line)? == 0 || !line.ends_with(b"\n") {
                break;
            }
            self.offset += line.len() as u64;

            let Ok(text) = std::str::from_utf8(&line) else {
                continue;
            };
            let relevant = match provider {
                Provider::Codex => {
                    text.contains("\"token_count\"") || text.contains("\"turn_context\"")
                }
                Provider::Claude => {
                    text.contains("\"quotaLimits\"")
                        || (include_usage && text.contains("\"usage\""))
                }
            };
            if !relevant {
                continue;
            }
            let Ok(record) = serde_json::from_str::<Value>(text) else {
                continue;
            };
            match provider {
                Provider::Codex => self.record_codex(&record, day),
                Provider::Claude => self.record_claude(&record, day),
            }
        }
        self.stamp = Some(stamp);
        Ok(())
    }

    fn record_codex(&mut self, record: &Value, day: Day) {
        let payload = &record["payload"];
        let timestamp = timestamp(record).filter(|time| day.contains(*time));
        if record["type"] == "turn_context" {
            if let Some(time) = timestamp {
                self.details.model(time, &payload["model"]);
            }
            return;
        }
        if record["type"] != "event_msg" || payload["type"] != "token_count" {
            return;
        }
        if let Some(time) = timestamp {
            let limits = &payload["rate_limits"];
            if limits["limit_id"].as_str().is_none_or(|id| id == "codex") {
                for name in ["primary", "secondary"] {
                    let window = &limits[name];
                    if let (Some(minutes), Some(percent)) = (
                        window["window_minutes"].as_u64(),
                        window["used_percent"]
                            .as_f64()
                            .filter(|percent| *percent >= 0.0),
                    ) {
                        self.details.limit(
                            time,
                            minutes,
                            Limit {
                                used_percent: Some(percent),
                                resets_at: reset_time(&window["resets_at"]),
                                reached: percent >= 100.0,
                            },
                        );
                    }
                }
            }
        }
        let info = &payload["info"];
        let Some(total) = info["total_token_usage"]["total_tokens"].as_u64() else {
            return;
        };
        let previous = self.codex_previous.replace(total);
        if timestamp.is_some() {
            let delta = previous
                .and_then(|last| total.checked_sub(last))
                .unwrap_or_else(|| {
                    info["last_token_usage"]["total_tokens"]
                        .as_u64()
                        .unwrap_or(total)
                });
            self.total = self.total.saturating_add(delta);
        }
    }

    fn record_claude(&mut self, record: &Value, day: Day) {
        if record["type"] != "assistant" {
            return;
        }
        let Some(time) = timestamp(record) else {
            return;
        };
        let today = day.contains(time);
        let quota = &record["quotaLimits"];
        let resets_at = reset_time(&quota["resetsAt"]);
        if let (Some(kind), Some(status)) =
            (quota["rateLimitType"].as_str(), quota["status"].as_str())
        {
            let minutes = match kind {
                "five_hour" => 300,
                "seven_day" => 10_080,
                _ => 0,
            };
            if matches!(status, "rejected" | "allowed" | "allowed_warning")
                && (today
                    || (time.unix_timestamp() < day.start_ms / 1000
                        && resets_at.is_some_and(|reset| reset > day.start_ms / 1000)))
            {
                self.details.limit(
                    time,
                    minutes,
                    Limit {
                        used_percent: None,
                        resets_at,
                        reached: status == "rejected",
                    },
                );
            }
        }
        if !today {
            return;
        }
        let message = &record["message"];
        let usage = &message["usage"];
        if !usage.is_object() {
            return;
        }
        if record["isApiErrorMessage"] != true {
            self.details.model(time, &message["model"]);
        }
        let Some(id) = message["id"].as_str().filter(|id| !id.is_empty()) else {
            return;
        };
        let count = [
            "input_tokens",
            "cache_creation_input_tokens",
            "cache_read_input_tokens",
            "output_tokens",
        ]
        .iter()
        .filter_map(|key| usage[*key].as_u64())
        .fold(0_u64, u64::saturating_add);
        let recorded = self.claude_messages.entry(id.to_owned()).or_default();
        self.total = self.total.saturating_add(count.saturating_sub(*recorded));
        *recorded = (*recorded).max(count);
    }
}

fn timestamp(record: &Value) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(record["timestamp"].as_str()?, &Rfc3339).ok()
}

fn reset_time(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .filter(|seconds| (1..253_402_300_800).contains(seconds))
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    tokens: u64,
    available: bool,
    read_error: bool,
    model: Option<String>,
    five_hour: Option<Limit>,
    weekly: Option<Limit>,
}

#[derive(Serialize)]
pub struct Snapshot {
    codex: Source,
    claude: Source,
}

struct Collector {
    codex: Vec<PathBuf>,
    claude: Vec<PathBuf>,
    day: Option<Day>,
    logs: HashMap<PathBuf, Log>,
}

impl Collector {
    fn snapshot(&mut self, day: Day) -> Snapshot {
        if self.day != Some(day) {
            self.logs.clear();
            self.day = Some(day);
        }
        let mut seen = HashSet::new();
        let codex = scan(&self.codex, Provider::Codex, day, &mut self.logs, &mut seen);
        let claude = scan(
            &self.claude,
            Provider::Claude,
            day,
            &mut self.logs,
            &mut seen,
        );
        self.logs.retain(|path, _| seen.contains(path));
        Snapshot { codex, claude }
    }
}

fn scan(
    roots: &[PathBuf],
    provider: Provider,
    day: Day,
    logs: &mut HashMap<PathBuf, Log>,
    seen: &mut HashSet<PathBuf>,
) -> Source {
    let lookback_ms = match provider {
        Provider::Claude => 7 * 24 * 60 * 60 * 1000,
        Provider::Codex => 0,
    };
    let mut source = Source::default();
    let mut details = Details::default();
    let mut directories = Vec::new();
    let mut codex_names = HashSet::new();
    for root in roots {
        match fs::symlink_metadata(root) {
            Ok(metadata) if metadata.is_dir() => {
                source.available = true;
                directories.push(root.clone());
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => source.read_error = true,
        }
    }

    while let Some(directory) = directories.pop() {
        let Ok(entries) = fs::read_dir(directory) else {
            source.read_error = true;
            continue;
        };
        for entry in entries {
            let Ok(entry) = entry else {
                source.read_error = true;
                continue;
            };
            let Ok(file_type) = entry.file_type() else {
                source.read_error = true;
                continue;
            };
            let path = entry.path();
            if file_type.is_dir() {
                directories.push(path);
                continue;
            }
            if !file_type.is_file() || path.extension().is_none_or(|ext| ext != "jsonl") {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                if let Some(log) = logs.get(&path) {
                    source.tokens = source.tokens.saturating_add(log.total);
                    merge_details(&mut details, &log.details);
                    seen.insert(path);
                }
                source.read_error = true;
                continue;
            };
            let stamp = Stamp::from(&metadata);
            if !day.may_include(stamp.modified, lookback_ms) {
                continue;
            }
            if matches!(provider, Provider::Codex) && !codex_names.insert(entry.file_name()) {
                continue;
            }
            let log = logs.entry(path.clone()).or_default();
            if log.read(&path, provider, day, stamp).is_err() {
                source.read_error = true;
            }
            source.tokens = source.tokens.saturating_add(log.total);
            merge_details(&mut details, &log.details);
            seen.insert(path);
        }
    }
    source.model = details.model.map(|reading| reading.value);
    source.five_hour = details.five_hour.map(|reading| reading.value);
    source.weekly = details.weekly.map(|reading| reading.value);
    source
}

fn merge_details(target: &mut Details, source: &Details) {
    fn merge<T: Clone>(target: &mut Option<Reading<T>>, source: &Option<Reading<T>>) {
        if let Some(new) = source
            && target
                .as_ref()
                .is_none_or(|old| new.timestamp > old.timestamp)
        {
            *target = Some(new.clone());
        }
    }

    merge(&mut target.model, &source.model);
    merge(&mut target.five_hour, &source.five_hour);
    merge(&mut target.weekly, &source.weekly);
}

pub struct TokenUsage(Arc<Mutex<Collector>>);

impl TokenUsage {
    pub fn new(home: Option<PathBuf>) -> Self {
        let provider_root = |variable, suffix| {
            std::env::var_os(variable)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .or_else(|| home.as_ref().map(|path| path.join(suffix)))
        };
        let codex = provider_root("CODEX_HOME", ".codex")
            .map(|root| vec![root.join("archived_sessions"), root.join("sessions")])
            .unwrap_or_default();
        let claude = provider_root("CLAUDE_CONFIG_DIR", ".claude")
            .map(|root| vec![root.join("projects")])
            .unwrap_or_default();
        Self(Arc::new(Mutex::new(Collector {
            codex,
            claude,
            day: None,
            logs: HashMap::new(),
        })))
    }
}

#[tauri::command]
pub async fn token_usage(
    state: tauri::State<'_, TokenUsage>,
    start_ms: i64,
    end_ms: i64,
) -> Result<Snapshot, String> {
    if start_ms < 0 || !(1..=100_800_000).contains(&end_ms.saturating_sub(start_ms)) {
        return Err("Invalid local day".into());
    }
    let collector = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let mut collector = collector.lock().map_err(|_| "Usage reader unavailable")?;
        Ok(collector.snapshot(Day { start_ms, end_ms }))
    })
    .await
    .map_err(|_| "Usage reader stopped")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    const DAY: Day = Day {
        start_ms: 1_767_052_800_000,
        end_ms: 1_767_139_200_000,
    };

    fn codex(timestamp: &str, total: u64, last: u64) -> Value {
        json!({
            "timestamp": timestamp,
            "type": "event_msg",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": {"total_tokens": total},
                    "last_token_usage": {"total_tokens": last}
                }
            }
        })
    }

    #[test]
    fn codex_uses_deltas_and_ignores_repeated_snapshots() {
        let mut log = Log::default();
        log.record_codex(&codex("2025-12-29T23:59:59Z", 1_000, 100), DAY);
        let first = codex("2025-12-30T00:00:00Z", 1_300, 300);
        log.record_codex(&first, DAY);
        log.record_codex(&first, DAY);
        log.record_codex(&codex("2025-12-30T07:00:01+07:00", 1_380, 80), DAY);
        log.record_codex(&codex("2025-12-31T00:00:00Z", 1_500, 120), DAY);
        assert_eq!(log.total, 380);
    }

    #[test]
    fn claude_counts_cache_and_latest_message_usage_once() {
        let mut log = Log::default();
        let mut record = json!({
            "type": "assistant",
            "timestamp": "2025-12-30T03:00:00Z",
            "message": {
                "id": "msg_1",
                "usage": {
                    "input_tokens": 10,
                    "cache_creation_input_tokens": 90,
                    "cache_read_input_tokens": 100,
                    "output_tokens": 5
                }
            }
        });
        log.record_claude(&record, DAY);
        record["message"]["usage"]["output_tokens"] = json!(15);
        log.record_claude(&record, DAY);
        log.record_claude(&record, DAY);
        record["message"]["usage"]["output_tokens"] = json!(9);
        log.record_claude(&record, DAY);
        assert_eq!(log.total, 215);
    }

    #[test]
    fn claude_reads_active_quota_from_yesterdays_file_without_counting_its_tokens() -> io::Result<()>
    {
        let root = std::env::temp_dir().join(format!(
            "clock-quota-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root)?;
        let mut file = File::create(root.join("session.jsonl"))?;
        let yesterday = DAY.start_ms as u64 / 1000 - 3600;
        for (window, reset) in [
            ("seven_day", yesterday + 86400),
            ("five_hour", yesterday + 300),
        ] {
            writeln!(
                file,
                "{}",
                json!({
                    "type": "assistant", "timestamp": "2025-12-29T23:00:00Z",
                    "message": {"id":"old", "usage":{"input_tokens":100}},
                    "quotaLimits": {"rateLimitType":window, "status":"rejected", "resetsAt":reset}
                })
            )?;
        }
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(yesterday))?;
        drop(file);
        let source = scan(
            std::slice::from_ref(&root),
            Provider::Claude,
            DAY,
            &mut HashMap::new(),
            &mut HashSet::new(),
        );
        fs::remove_dir_all(root)?;
        assert!(source.weekly.unwrap().reached);
        assert!(source.five_hour.is_none());
        assert_eq!(source.tokens, 0);
        Ok(())
    }

    #[test]
    fn quota_keeps_latest_report_per_window_and_tracks_models() {
        let mut log = Log::default();
        let context = json!({
            "type": "turn_context",
            "timestamp": "2025-12-30T10:00:00Z",
            "payload": {"model": "gpt-test"}
        });
        log.record_codex(&context, DAY);
        assert_eq!(log.details.model.as_ref().unwrap().value, "gpt-test");

        let mut event = codex("2025-12-30T10:01:00Z", 100, 100);
        event["payload"]["rate_limits"] = json!({
            "limit_id": "codex",
            "primary": {"window_minutes": 10_080, "used_percent": 38.5, "resets_at": 1_767_571_200_i64},
            "secondary": {"window_minutes": 300, "used_percent": 19.0}
        });
        log.record_codex(&event, DAY);
        event["timestamp"] = json!("2025-12-30T09:58:00Z");
        event["payload"]["rate_limits"]["secondary"]["used_percent"] = json!(2.0);
        log.record_codex(&event, DAY);
        assert_eq!(
            log.details.five_hour.unwrap().value.used_percent,
            Some(19.0)
        );
        assert_eq!(log.details.weekly.unwrap().value.used_percent, Some(38.5));

        let mut claude = Log::default();
        claude.record_claude(
            &json!({
                "type": "assistant",
                "timestamp": "2025-12-30T10:00:00Z",
                "message": {"id": "fixture", "model": "claude-test", "usage": {"input_tokens": 1}}
            }),
            DAY,
        );
        claude.record_claude(&json!({
            "type": "assistant",
            "timestamp": "2025-12-30T10:15:00Z",
            "message": {"model": "<synthetic>"},
            "quotaLimits": {"rateLimitType": "seven_day", "status": "rejected", "resetsAt": 1_767_571_200_i64}
        }), DAY);
        assert_eq!(claude.details.model.unwrap().value, "claude-test");
        let weekly = claude.details.weekly.unwrap().value;
        assert!(weekly.reached);
        assert_eq!(weekly.used_percent, None);
        assert!(claude.details.five_hour.is_none());
    }

    #[test]
    fn log_resumes_at_partial_record_and_recounts_truncated_file() -> io::Result<()> {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("clock-widget-{}-{nonce}.jsonl", std::process::id()));
        let mut file = File::options().write(true).create_new(true).open(&path)?;
        let first = codex("2025-12-30T00:00:00Z", 100, 100);
        let second = codex("2025-12-30T00:01:00Z", 150, 50).to_string();
        let split = second.len() / 2;
        writeln!(file, "{first}")?;
        file.write_all(&second.as_bytes()[..split])?;

        let mut log = Log::default();
        log.read(&path, Provider::Codex, DAY, Stamp::from(&file.metadata()?))?;
        assert_eq!(log.total, 100);

        file.write_all(&second.as_bytes()[split..])?;
        file.write_all(b"\n")?;
        log.read(&path, Provider::Codex, DAY, Stamp::from(&file.metadata()?))?;
        assert_eq!(log.total, 150);

        drop(file);
        let replacement = codex("2025-12-30T00:01:00Z", 35, 35);
        fs::write(&path, format!("{replacement}\n"))?;
        log.read(
            &path,
            Provider::Codex,
            DAY,
            Stamp::from(&fs::metadata(&path)?),
        )?;
        fs::remove_file(path)?;
        assert_eq!(log.total, 35);
        Ok(())
    }
}
