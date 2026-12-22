use lettre::message::{header::ContentType, Mailbox, Message};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const WORKSPACE_HOST: &str = "buyo-studio.vercel.app";
const FONT_TEXT: &str = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const FONT_DISPLAY: &str = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const GMT_PLUS_7_SECS: i64 = 7 * 3600;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifySmtpRequest {
    pub user: String,
    pub pass: String,
    pub host: Option<String>,
    pub port: Option<u16>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifySmtpResponse {
    pub success: bool,
    pub smtp_port: u16,
    pub message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmtpConfigPayload {
    pub user: String,
    pub pass: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub sender_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendReminderEmailRequest {
    pub to: String,
    pub subject: Option<String>,
    pub content: Option<String>,
    pub note_title: Option<String>,
    pub task_text: Option<String>,
    pub due_at: Option<String>,
    pub workspace_url: Option<String>,
    pub smtp_config: SmtpConfigPayload,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendReminderEmailResponse {
    pub success: bool,
    pub message: String,
}

fn is_private_or_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

async fn validate_smtp_host(host: &str, port: u16) -> Result<(), String> {
    let lower = host.trim().to_ascii_lowercase();
    if lower.is_empty()
        || lower == "localhost"
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower.ends_with(".localhost")
    {
        return Err("Máy chủ SMTP nội bộ không được phép vì lý do bảo mật.".to_string());
    }

    if let Ok(ip) = lower.parse::<IpAddr>() {
        if is_private_or_loopback_ip(ip) {
            return Err("Địa chỉ IP SMTP nội bộ bị chặn vì lý do bảo mật.".to_string());
        }
        return Ok(());
    }

    let addrs = tokio::net::lookup_host((lower.as_str(), port))
        .await
        .map_err(|_| format!("Không thể phân giải máy chủ SMTP: {host}"))?;

    let mut found_any = false;
    for addr in addrs {
        found_any = true;
        if is_private_or_loopback_ip(addr.ip()) {
            return Err("Máy chủ SMTP trỏ về mạng nội bộ bị chặn vì lý do bảo mật.".to_string());
        }
    }
    if !found_any {
        return Err(format!("Không tìm thấy địa chỉ cho máy chủ SMTP: {host}"));
    }
    Ok(())
}

fn build_mailer(
    host: &str,
    port: u16,
    user: &str,
    pass: &str,
) -> Result<AsyncSmtpTransport<Tokio1Executor>, String> {
    let creds = Credentials::new(user.trim().to_string(), pass.to_string());
    let timeout = Some(Duration::from_secs(20));

    let builder = if port == 587 {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host)
            .map_err(|e| format!("Cấu hình STARTTLS SMTP không hợp lệ: {e}"))?
            .port(port)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::relay(host)
            .map_err(|e| format!("Cấu hình TLS SMTP không hợp lệ: {e}"))?
            .port(port)
    };

    Ok(builder.credentials(creds).timeout(timeout).build())
}

fn escape_html(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn defang_auto_link(escaped: &str) -> String {
    escaped.replace('.', "&#8203;.").replace('@', "&#8203;@")
}

/// Howard Hinnant civil-from-days algorithm (zero external crate needed).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let y = y + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m_adj = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * m_adj + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

fn format_unix_secs_gmt7(unix_secs: i64) -> String {
    let local_secs = unix_secs + GMT_PLUS_7_SECS;
    let days = local_secs.div_euclid(86400);
    let secs_of_day = local_secs.rem_euclid(86400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let (year, month, day) = civil_from_days(days);
    format!("{hour:02}:{minute:02}, {day:02}/{month:02}/{year:04}")
}

fn current_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn parse_due_at(raw: &str) -> Option<(String, i64)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Date-only YYYY-MM-DD (e.g. PO delivery date) -> display DD/MM/YYYY, overdue after 23:59:59 GMT+7
    if trimmed.len() == 10 && trimmed.as_bytes()[4] == b'-' && trimmed.as_bytes()[7] == b'-' {
        let year: i64 = trimmed[0..4].parse().ok()?;
        let month: u32 = trimmed[5..7].parse().ok()?;
        let day: u32 = trimmed[8..10].parse().ok()?;
        if (1..=12).contains(&month) && (1..=31).contains(&day) {
            let days = days_from_civil(year, month, day);
            let end_of_day_gmt7_utc = days * 86400 + 23 * 3600 + 59 * 60 + 59 - GMT_PLUS_7_SECS;
            return Some((format!("{day:02}/{month:02}/{year:04}"), end_of_day_gmt7_utc));
        }
    }

    // ISO-8601 datetime YYYY-MM-DDTHH:MM(:SS)?(Z|+HH:MM|-HH:MM)?
    if trimmed.len() >= 16
        && trimmed.as_bytes()[4] == b'-'
        && trimmed.as_bytes()[7] == b'-'
        && (trimmed.as_bytes()[10] == b'T' || trimmed.as_bytes()[10] == b' ')
        && trimmed.as_bytes()[13] == b':'
    {
        let year: i64 = trimmed[0..4].parse().ok()?;
        let month: u32 = trimmed[5..7].parse().ok()?;
        let day: u32 = trimmed[8..10].parse().ok()?;
        let hour: i64 = trimmed[11..13].parse().ok()?;
        let minute: i64 = trimmed[14..16].parse().ok()?;
        let rest = &trimmed[16..];
        let (second, tz_part) = if rest.starts_with(':') && rest.len() >= 3 {
            let sec: i64 = rest[1..3].parse().unwrap_or(0);
            let after_sec = &rest[3..];
            let tz = if let Some(dot_rest) = after_sec.strip_prefix('.') {
                let digit_len = dot_rest.bytes().take_while(|b| b.is_ascii_digit()).count();
                &dot_rest[digit_len..]
            } else {
                after_sec
            };
            (sec, tz)
        } else {
            (0, rest)
        };

        let offset_secs: i64 = if tz_part.eq_ignore_ascii_case("z") {
            0
        } else if tz_part.len() >= 6
            && (tz_part.starts_with('+') || tz_part.starts_with('-'))
            && tz_part.as_bytes()[3] == b':'
        {
            let sign = if tz_part.starts_with('-') { -1 } else { 1 };
            let oh: i64 = tz_part[1..3].parse().unwrap_or(0);
            let om: i64 = tz_part[4..6].parse().unwrap_or(0);
            sign * (oh * 3600 + om * 60)
        } else {
            // Naive local datetime -> assume GMT+7
            GMT_PLUS_7_SECS
        };

        let days = days_from_civil(year, month, day);
        let unix_secs = days * 86400 + hour * 3600 + minute * 60 + second - offset_secs;
        return Some((format_unix_secs_gmt7(unix_secs), unix_secs));
    }

    None
}

fn is_smtp_test_email(
    task_text: Option<&str>,
    subject: Option<&str>,
    note_title: Option<&str>,
    content: Option<&str>,
) -> bool {
    if task_text.map(str::trim).filter(|s| !s.is_empty()).is_some() {
        return false;
    }
    let combined = format!(
        "{} {} {}",
        subject.unwrap_or(""),
        note_title.unwrap_or(""),
        content.unwrap_or("")
    )
    .to_lowercase();

    let patterns = [
        "kiểm tra kết nối",
        "kiểm tra smtp",
        "kiểm tra email",
        "kiểm tra mail",
        "kết nối gmail smtp",
        "kết nối smtp",
        "smtp đã sẵn sàng",
        "gửi mail tự động đã sẵn sàng",
        "test smtp",
        "smtp test",
        "test email",
        "test mail",
        "test kết nối",
    ];
    patterns.iter().any(|p| combined.contains(p))
}

fn format_apple_body_paragraphs(raw_text: &str) -> String {
    let blocks: Vec<&str> = raw_text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if blocks.is_empty() {
        return String::new();
    }

    let last_idx = blocks.len() - 1;
    blocks
        .into_iter()
        .enumerate()
        .map(|(idx, line)| {
            let lower = line.to_lowercase();
            let is_greeting = idx == 0
                && line.chars().count() <= 60
                && (lower.starts_with("chào")
                    || lower.starts_with("kính chào")
                    || lower.starts_with("xin chào")
                    || lower.starts_with("thân gửi"));
            let mb = if idx == last_idx {
                "0"
            } else if is_greeting {
                "10px"
            } else {
                "14px"
            };
            let weight = if is_greeting { "500" } else { "400" };
            let cls = if is_greeting {
                "fm-primary"
            } else {
                "fm-body-text"
            };
            format!(
                r#"<p class="{cls}" style="margin:0 0 {mb} 0;font-family:{FONT_TEXT};font-size:15px;font-weight:{weight};line-height:24px;letter-spacing:-0.01em;color:#1D1D1F;">{}</p>"#,
                escape_html(line)
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn build_spec_row(label: &str, value_html: &str, is_last: bool) -> String {
    let border_style = if is_last {
        ""
    } else {
        "border-bottom:1px solid #E5E5EA;"
    };
    let border_class = if is_last { "" } else { "fm-sep" };
    format!(
        r#"
                <tr>
                  <td class="{border_class}" style="padding:12px 0;{border_style}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="fm-row-l fm-muted" valign="top" style="font-family:{FONT_TEXT};font-size:13px;font-weight:400;line-height:20px;letter-spacing:-0.008em;color:#6E6E73;padding-right:16px;white-space:nowrap;">
                          {label}
                        </td>
                        <td class="fm-row-v fm-primary" align="right" valign="top" style="font-family:{FONT_TEXT};font-size:13.5px;font-weight:500;line-height:20px;letter-spacing:-0.01em;color:#1D1D1F;font-variant-numeric:tabular-nums;word-break:break-word;">
                          {value_html}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>"#
    )
}

fn resolve_workspace_url(custom: Option<&str>) -> String {
    if let Some(raw) = custom
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
    {
        return raw.trim_end_matches('/').to_string();
    }
    format!("https://{WORKSPACE_HOST}")
}

fn build_reminder_email_html(
    payload: &SendReminderEmailRequest,
    host: &str,
    port: u16,
    now_unix_secs: i64,
) -> String {
    let raw_note_title = payload.note_title.as_deref().map(str::trim).unwrap_or("");
    let raw_task_text = payload.task_text.as_deref().map(str::trim).unwrap_or("");
    let raw_subject = payload
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Thông báo từ Buyo");
    let raw_content = payload
        .content
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(payload.task_text.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .or(payload.note_title.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .unwrap_or("Bạn có một lời nhắc công việc cần xử lý trên Buyo.");

    let safe_note_title = escape_html(raw_note_title);
    let safe_task_text = escape_html(raw_task_text);
    let safe_subject = escape_html(raw_subject);
    let safe_smtp_host = defang_auto_link(&escape_html(host));
    let safe_to = defang_auto_link(&escape_html(payload.to.trim()));
    let safe_port = escape_html(&port.to_string());

    let workspace_url = resolve_workspace_url(payload.workspace_url.as_deref());
    let logo_url = format!("{workspace_url}/logo-circle.png?v=4");

    let is_test_email = is_smtp_test_email(
        payload.task_text.as_deref(),
        payload.subject.as_deref(),
        payload.note_title.as_deref(),
        payload.content.as_deref(),
    );

    let parsed_due = payload.due_at.as_deref().and_then(parse_due_at);
    let due_display = parsed_due
        .as_ref()
        .map(|(formatted, _)| formatted.clone())
        .or_else(|| {
            payload
                .due_at
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
        });
    let is_overdue = parsed_due
        .as_ref()
        .map(|(_, due_unix)| *due_unix < now_unix_secs)
        .unwrap_or(false);

    let sent_full_date = format_unix_secs_gmt7(now_unix_secs);

    let status_text = if is_test_email {
        "Đã kết nối"
    } else if is_overdue {
        "Quá hạn"
    } else {
        "Nhắc việc"
    };

    let accent_hex = if is_test_email {
        "#1D8348"
    } else if is_overdue {
        "#D70015"
    } else {
        "#0071E3"
    };
    let accent_class = if is_test_email {
        "fm-accent-green"
    } else if is_overdue {
        "fm-accent-red"
    } else {
        "fm-accent-blue"
    };
    let cta_bg = if is_overdue { "#D70015" } else { "#0071E3" };
    let dark_cta_bg = if is_overdue { "#FF453A" } else { "#0A84FF" };

    let headline = if is_test_email {
        "Kết nối Gmail SMTP đã sẵn sàng".to_string()
    } else if !safe_task_text.is_empty() {
        safe_task_text.clone()
    } else if !safe_note_title.is_empty() {
        safe_note_title.clone()
    } else {
        safe_subject.clone()
    };

    let preheader_text = if is_test_email {
        format!("Kết nối Gmail SMTP ({host}) đã xác thực thành công - Buyo.")
    } else {
        let base = if !raw_task_text.is_empty() {
            raw_task_text
        } else if !raw_note_title.is_empty() {
            raw_note_title
        } else {
            raw_subject
        };
        match &due_display {
            Some(due) => format!("{base} · Hạn: {due}"),
            None => base.to_string(),
        }
    };

    let body_html = format_apple_body_paragraphs(raw_content);
    let body_section = if body_html.is_empty() {
        String::new()
    } else {
        format!(r#"<tr><td style="padding:0 0 24px 0;">{body_html}</td></tr>"#)
    };

    let mut spec_rows: Vec<(&str, String)> = Vec::new();
    if is_test_email {
        spec_rows.push((
            "Trạng thái",
            r#"<span class="fm-accent-green" style="color:#1D8348;font-weight:500;">Sẵn sàng &middot; TLS 1.2+</span>"#.to_string(),
        ));
        spec_rows.push((
            "Máy chủ",
            format!(
                r#"<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">{safe_smtp_host}</span>"#
            ),
        ));
        spec_rows.push((
            "Bảo mật",
            format!("Cổng {safe_port} &middot; SSL/TLS"),
        ));
        if !safe_to.is_empty() {
            spec_rows.push((
                "Hộp thư nhận",
                format!(
                    r#"<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">{safe_to}</span>"#
                ),
            ));
        }
        spec_rows.push((
            "Thời gian",
            format!("{} (GMT+7)", escape_html(&sent_full_date)),
        ));
    } else {
        if !safe_note_title.is_empty() {
            spec_rows.push(("Ghi chú", safe_note_title));
        }
        if let Some(due) = &due_display {
            let due_cls = if is_overdue {
                "fm-accent-red"
            } else {
                "fm-primary"
            };
            let due_color = if is_overdue { "#D70015" } else { "#1D1D1F" };
            let overdue_suffix = if is_overdue {
                " &middot; Quá hạn"
            } else {
                ""
            };
            spec_rows.push((
                "Thời hạn",
                format!(
                    r#"<span class="{due_cls}" style="color:{due_color};font-weight:500;">{}{overdue_suffix}</span>"#,
                    escape_html(due)
                ),
            ));
        }
        if !safe_to.is_empty() {
            spec_rows.push((
                "Người nhận",
                format!(
                    r#"<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">{safe_to}</span>"#
                ),
            ));
        }
        spec_rows.push((
            "Gửi lúc",
            format!("{} (GMT+7)", escape_html(&sent_full_date)),
        ));
    }

    let last_spec = spec_rows.len().saturating_sub(1);
    let spec_rows_html: String = spec_rows
        .into_iter()
        .enumerate()
        .map(|(idx, (label, val))| build_spec_row(label, &val, idx == last_spec))
        .collect();

    let cta_label = if is_test_email {
        "Mở Buyo"
    } else {
        "Xem trong Buyo"
    };
    let safe_preheader = escape_html(&preheader_text);

    format!(
        r#"<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>{safe_subject}</title>
  <style>
    :root {{ color-scheme: light dark; supported-color-schemes: light dark; }}
    body, table, td, p, a {{ -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }}
    table, td {{ mso-table-lspace: 0pt; mso-table-rspace: 0pt; }}
    img {{ -ms-interpolation-mode: bicubic; border: 0; outline: none; text-decoration: none; }}
    a[x-apple-data-detectors], #MessageViewBody a, u + #body a {{
      color: inherit !important;
      text-decoration: none !important;
      font-size: inherit !important;
      font-family: inherit !important;
      font-weight: inherit !important;
      line-height: inherit !important;
    }}

    @media (prefers-color-scheme: dark) {{
      body, .fm-canvas {{ background-color: #1C1C1E !important; color: #F5F5F7 !important; }}
      .fm-panel {{ background-color: #2C2C2E !important; }}
      .fm-sep {{ border-color: #3A3A3C !important; }}
      .fm-primary {{ color: #F5F5F7 !important; }}
      .fm-body-text {{ color: #E5E5EA !important; }}
      .fm-muted {{ color: #98989D !important; }}
      .fm-accent-green {{ color: #30D158 !important; }}
      .fm-accent-blue {{ color: #2997FF !important; }}
      .fm-accent-red {{ color: #FF453A !important; }}
      .fm-cta {{ background-color: {dark_cta_bg} !important; color: #FFFFFF !important; }}
      .fm-cta span {{ color: #FFFFFF !important; }}
    }}

    [data-ogsc] .fm-canvas {{ background-color: #1C1C1E !important; }}
    [data-ogsc] .fm-panel {{ background-color: #2C2C2E !important; }}
    [data-ogsc] .fm-sep {{ border-color: #3A3A3C !important; }}
    [data-ogsc] .fm-primary {{ color: #F5F5F7 !important; }}
    [data-ogsc] .fm-body-text {{ color: #E5E5EA !important; }}
    [data-ogsc] .fm-muted {{ color: #98989D !important; }}
    [data-ogsc] .fm-accent-green {{ color: #30D158 !important; }}
    [data-ogsc] .fm-accent-blue {{ color: #2997FF !important; }}
    [data-ogsc] .fm-accent-red {{ color: #FF453A !important; }}
    [data-ogsc] .fm-cta span {{ color: #FFFFFF !important; }}

    @media only screen and (max-width: 600px) {{
      .fm-outer {{ padding: 24px 18px 32px 18px !important; }}
      .fm-headline {{ font-size: 22px !important; line-height: 28px !important; }}
      .fm-panel-pad {{ padding: 4px 16px !important; }}
      .fm-row-l, .fm-row-v {{ display: block !important; width: 100% !important; text-align: left !important; padding-right: 0 !important; }}
      .fm-row-v {{ padding-top: 2px !important; }}
      .fm-cta {{ display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }}
    }}
  </style>
</head>
<body id="body" class="fm-canvas" style="margin:0;padding:0;background-color:#FFFFFF;font-family:{FONT_TEXT};color:#1D1D1F;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:transparent;">
    {safe_preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-canvas" style="background-color:#FFFFFF;width:100%;">
    <tr>
      <td align="center" class="fm-outer" style="padding:36px 24px 40px 24px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">

          <!-- Apple-style Minimal Brand Bar -->
          <tr>
            <td style="padding:0 0 28px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:10px;">
                          <img src="{logo_url}" width="32" height="32" alt="Buyo" style="display:block;width:32px;height:32px;border-radius:50%;border:0;outline:none;text-decoration:none;" />
                        </td>
                        <td valign="middle">
                          <div class="fm-primary" style="font-family:{FONT_DISPLAY};font-size:15px;font-weight:600;line-height:19px;letter-spacing:-0.016em;color:#1D1D1F;">
                            Buyo
                          </div>
                          <div class="fm-muted" style="font-family:{FONT_TEXT};font-size:12px;font-weight:400;line-height:15px;color:#86868B;">
                            Gọn việc trọn nhịp
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="white-space:nowrap;">
                    <span class="{accent_class}" style="font-family:{FONT_TEXT};font-size:12.5px;font-weight:500;line-height:16px;letter-spacing:-0.008em;color:{accent_hex};">
                      {status_text}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple-style Semibold Headline -->
          <tr>
            <td style="padding:0 0 18px 0;">
              <h1 class="fm-headline fm-primary" style="margin:0;font-family:{FONT_DISPLAY};font-size:26px;font-weight:600;line-height:32px;letter-spacing:-0.025em;color:#1D1D1F;">
                {headline}
              </h1>
            </td>
          </tr>

          <!-- Clean Editorial Body -->
          {body_section}

          <!-- Apple-style Soft Neutral Summary Panel -->
          <tr>
            <td style="padding:0 0 28px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-panel" style="width:100%;background-color:#F5F5F7;border-radius:12px;">
                <tr>
                  <td class="fm-panel-pad" style="padding:4px 20px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                      {spec_rows_html}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple Pill CTA Button -->
          <tr>
            <td style="padding:0 0 36px 0;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left">
                    <a href="{workspace_url}" target="_blank" rel="noopener noreferrer" class="fm-cta" style="display:inline-block;padding:11px 24px;background-color:{cta_bg};color:#FFFFFF !important;font-family:{FONT_TEXT};font-size:14px;font-weight:500;line-height:20px;letter-spacing:-0.01em;text-decoration:none;border-radius:980px;">
                      <span style="color:#FFFFFF;text-decoration:none;">{cta_label}</span>
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple Quiet Hairline Footer -->
          <tr>
            <td class="fm-sep" style="padding:20px 0 0 0;border-top:1px solid #E5E5EA;">
              <div class="fm-muted" style="font-family:{FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#86868B;">
                Buyo &middot; Gọn việc trọn nhịp
              </div>
              <div class="fm-muted" style="font-family:{FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#86868B;margin-top:2px;">
                Email được gửi tự động từ cấu hình SMTP cá nhân trên
                <a href="{workspace_url}" target="_blank" rel="noopener noreferrer" class="fm-accent-blue" style="color:#0071E3;text-decoration:none;"><span style="color:#0071E3;text-decoration:none;">{WORKSPACE_HOST}</span></a>.
              </div>
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>"#
    )
}

#[tauri::command]
pub async fn verify_smtp(payload: VerifySmtpRequest) -> Result<VerifySmtpResponse, String> {
    let host = payload
        .host
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("smtp.gmail.com");
    let preferred_port = payload.port.unwrap_or(465);
    let user = payload.user.trim();
    let pass = payload.pass.trim();

    if user.is_empty() || pass.is_empty() {
        return Err("Thiếu địa chỉ email hoặc mật khẩu ứng dụng SMTP.".to_string());
    }

    validate_smtp_host(host, preferred_port).await?;

    let primary_mailer = build_mailer(host, preferred_port, user, pass)?;
    match primary_mailer.test_connection().await {
        Ok(true) => Ok(VerifySmtpResponse {
            success: true,
            smtp_port: preferred_port,
            message: "Xác thực SMTP trực tiếp từ Buyo Desktop thành công.".to_string(),
        }),
        primary_err => {
            let fallback_port = if preferred_port == 465 { 587 } else { 465 };
            let fallback_mailer = build_mailer(host, fallback_port, user, pass)?;
            match fallback_mailer.test_connection().await {
                Ok(true) => Ok(VerifySmtpResponse {
                    success: true,
                    smtp_port: fallback_port,
                    message: "Xác thực SMTP trực tiếp từ Buyo Desktop thành công.".to_string(),
                }),
                _ => {
                    let detail = match primary_err {
                        Ok(false) => "Máy chủ SMTP từ chối xác thực.".to_string(),
                        Err(e) => format!("Xác thực SMTP thất bại: {e}"),
                        _ => "Xác thực SMTP thất bại.".to_string(),
                    };
                    Err(detail)
                }
            }
        }
    }
}

#[tauri::command]
pub async fn send_reminder_email(
    payload: SendReminderEmailRequest,
) -> Result<SendReminderEmailResponse, String> {
    let cfg = &payload.smtp_config;
    let host = cfg
        .host
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("smtp.gmail.com");
    let port = cfg.port.unwrap_or(465);
    let user = cfg.user.trim();
    let pass = cfg.pass.trim();
    let to_addr = payload.to.trim();

    if user.is_empty() || pass.is_empty() {
        return Err("Chưa cấu hình tài khoản SMTP.".to_string());
    }
    if to_addr.is_empty() {
        return Err("Thiếu địa chỉ email người nhận.".to_string());
    }

    validate_smtp_host(host, port).await?;

    let sender_name = cfg
        .sender_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Buyo");

    let from_mailbox: Mailbox = format!("{sender_name} <{user}>")
        .parse()
        .map_err(|_| "Địa chỉ email gửi không hợp lệ.".to_string())?;
    let to_mailbox: Mailbox = to_addr
        .parse()
        .map_err(|_| "Địa chỉ email người nhận không hợp lệ.".to_string())?;

    let subject = payload
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(payload.task_text.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .or(payload.note_title.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .unwrap_or("Nhắc việc từ Buyo");

    let html_body = build_reminder_email_html(&payload, host, port, current_unix_secs());

    let email = Message::builder()
        .from(from_mailbox)
        .to(to_mailbox)
        .subject(subject)
        .header(ContentType::TEXT_HTML)
        .body(html_body)
        .map_err(|e| format!("Không thể tạo nội dung email: {e}"))?;

    let mailer = build_mailer(host, port, user, pass)?;
    mailer
        .send(email)
        .await
        .map_err(|e| format!("Gửi email trực tiếp thất bại: {e}"))?;

    Ok(SendReminderEmailResponse {
        success: true,
        message: "Đã gửi email thông báo trực tiếp từ Buyo Desktop.".to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_cfg() -> SmtpConfigPayload {
        SmtpConfigPayload {
            user: "sender@example.com".to_string(),
            pass: "secret".to_string(),
            host: Some("smtp.gmail.com".to_string()),
            port: Some(465),
            sender_name: Some("Buyo".to_string()),
        }
    }

    #[test]
    fn po_reminder_is_not_misclassified_as_smtp_test_email() {
        let req = SendReminderEmailRequest {
            to: "gochee.nhdk@gmail.com".to_string(),
            subject: Some("[Buyo PO] Hôm nay giao hàng: 126255".to_string()),
            content: Some(
                "Đơn mua hàng 126255 (CÔNG TY TNHH V VÀ V) có lịch giao hàng ngày 22/12/2026. Vui lòng kiểm tra hàng thực tế đã về kho chưa và cập nhật trạng thái trên Buyo.".to_string(),
            ),
            note_title: Some("Đơn mua hàng 126255".to_string()),
            task_text: None,
            due_at: Some("2026-12-22".to_string()),
            workspace_url: None,
            smtp_config: sample_cfg(),
        };

        // Morning of 2026-12-22 09:03 GMT+7 -> 02:03 UTC
        let now_unix = days_from_civil(2026, 12, 22) * 86400 + 2 * 3600 + 3 * 60;
        let html = build_reminder_email_html(&req, "smtp.gmail.com", 465, now_unix);

        assert!(html.contains("/logo-circle.png?v=4"));
        assert!(html.contains("Gọn việc trọn nhịp"));
        assert!(html.contains("Nhắc việc"));
        assert!(!html.contains("Kết nối Gmail SMTP đã sẵn sàng"));
        assert!(!html.contains("Quá hạn"));
        assert!(html.contains("22/12/2026"));
        assert!(html.contains("Xem trong Buyo"));
        assert!(!html.contains("BUYO DESKTOP"));
    }

    #[test]
    fn smtp_test_email_uses_apple_connected_template() {
        let req = SendReminderEmailRequest {
            to: "gochee.nhdk@gmail.com".to_string(),
            subject: Some("Kiểm tra kết nối Gmail SMTP - Buyo".to_string()),
            content: Some("Hệ thống gửi mail tự động đã sẵn sàng.".to_string()),
            note_title: None,
            task_text: None,
            due_at: None,
            workspace_url: None,
            smtp_config: sample_cfg(),
        };

        let now_unix = days_from_civil(2026, 12, 22) * 86400 + 2 * 3600 + 3 * 60;
        let html = build_reminder_email_html(&req, "smtp.gmail.com", 465, now_unix);

        assert!(html.contains("Đã kết nối"));
        assert!(html.contains("Kết nối Gmail SMTP đã sẵn sàng"));
        assert!(html.contains("Sẵn sàng &middot; TLS 1.2+"));
        assert!(html.contains("Cổng 465 &middot; SSL/TLS"));
        assert!(html.contains("Mở Buyo"));
    }
}
