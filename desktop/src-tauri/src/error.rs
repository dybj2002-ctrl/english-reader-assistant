use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const ER_OK: &str = "ER-0000";
pub const ER_UNAUTHORIZED: &str = "ER-1001";
pub const ER_PAIR_CODE_INVALID: &str = "ER-1002";
pub const ER_PAIR_CODE_EXPIRED: &str = "ER-1003";
pub const ER_VERSION_UNSUPPORTED: &str = "ER-1004";
pub const ER_ORIGIN_NOT_ALLOWED: &str = "ER-1005";
pub const ER_PAYLOAD_TOO_LARGE: &str = "ER-1006";
pub const ER_VALIDATION_FAILED: &str = "ER-1007";
pub const ER_NOT_FOUND: &str = "ER-1008";
pub const ER_CONFLICT: &str = "ER-1009";
pub const ER_RATE_LIMITED: &str = "ER-1010";
pub const ER_AI_NOT_CONFIGURED: &str = "ER-1011";
pub const ER_AI_QUOTA_EXCEEDED: &str = "ER-1012";
pub const ER_AI_UPSTREAM_ERROR: &str = "ER-1013";
pub const ER_AI_TIMEOUT: &str = "ER-1014";
pub const ER_INTERNAL: &str = "ER-1015";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Vec<Value>>,
}

impl ApiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into(), details: None }
    }
    pub fn validation(message: impl Into<String>) -> Self { Self::new(ER_VALIDATION_FAILED, message) }
    pub fn not_found(message: impl Into<String>) -> Self { Self::new(ER_NOT_FOUND, message) }
    pub fn conflict(message: impl Into<String>) -> Self { Self::new(ER_CONFLICT, message) }
    pub fn internal(message: impl Into<String>) -> Self { Self::new(ER_INTERNAL, message) }
    pub fn unauthorized(message: impl Into<String>) -> Self { Self::new(ER_UNAUTHORIZED, message) }
    pub fn http_status(&self) -> StatusCode {
        match self.code.as_str() {
            ER_UNAUTHORIZED | ER_PAIR_CODE_INVALID | ER_PAIR_CODE_EXPIRED => StatusCode::UNAUTHORIZED,
            ER_VERSION_UNSUPPORTED => StatusCode::UPGRADE_REQUIRED,
            ER_ORIGIN_NOT_ALLOWED => StatusCode::FORBIDDEN,
            ER_PAYLOAD_TOO_LARGE => StatusCode::PAYLOAD_TOO_LARGE,
            ER_VALIDATION_FAILED => StatusCode::UNPROCESSABLE_ENTITY,
            ER_NOT_FOUND => StatusCode::NOT_FOUND,
            ER_CONFLICT => StatusCode::CONFLICT,
            ER_RATE_LIMITED => StatusCode::TOO_MANY_REQUESTS,
            // ER-1011~1014 为 AI 业务态，HTTP 200（架构 §5.1）
            ER_AI_NOT_CONFIGURED | ER_AI_QUOTA_EXCEEDED | ER_AI_UPSTREAM_ERROR | ER_AI_TIMEOUT => StatusCode::OK,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}
impl std::error::Error for ApiError {}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = self.http_status();
        (status, Json(serde_json::json!({ "ok": false, "error": self }))).into_response()
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        tracing::error!("sqlite error: {e}");
        ApiError::internal(format!("数据库错误：{e}"))
    }
}
impl From<r2d2::Error> for ApiError {
    fn from(e: r2d2::Error) -> Self {
        tracing::error!("pool error: {e}");
        ApiError::internal(format!("数据库连接池错误：{e}"))
    }
}
impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        tracing::error!("internal error: {e:#}");
        ApiError::internal(e.to_string())
    }
}
impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self { ApiError::internal(format!("IO 错误：{e}")) }
}

pub type ApiResult<T> = Result<T, ApiError>;