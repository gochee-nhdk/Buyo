use lettre::message::{header::ContentType, Mailbox, Message};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifySmtpRequest {
    pub user: String,
    pub pass: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub sender_name: Option<String>,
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

    let title = payload
        .subject
        .as_deref()
        .or(payload.task_text.as_deref())
        .or(payload.note_title.as_deref())
        .unwrap_or("Nhắc việc từ Buyo");

    let body_text = payload
        .content
        .as_deref()
        .or(payload.task_text.as_deref())
        .or(payload.note_title.as_deref())
        .unwrap_or("Bạn có một lời nhắc công việc cần xử lý trên Buyo.");

    let due_line = payload
        .due_at
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|d| format!("<p style=\"margin:12px 0 0;color:#6e6e73;font-size:13px;\">Thời hạn: <strong>{}</strong></p>", escape_html(d)))
        .unwrap_or_default();

    let html_body = format!(
        "<!doctype html><html><body style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f7;padding:24px;color:#1d1d1f;\"><div style=\"max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:24px;border:1px solid #e5e5ea;\"><div style=\"font-size:12px;font-weight:600;color:#0071e3;letter-spacing:0.04em;text-transform:uppercase;\">Buyo Desktop</div><h2 style=\"margin:8px 0 12px;font-size:18px;color:#1d1d1f;\">{}</h2><p style=\"margin:0;line-height:1.6;font-size:14px;color:#1d1d1f;white-space:pre-line;\">{}</p>{}</div></body></html>",
        escape_html(title),
        escape_html(body_text),
        due_line
    );

    let email = Message::builder()
        .from(from_mailbox)
        .to(to_mailbox)
        .subject(title)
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
