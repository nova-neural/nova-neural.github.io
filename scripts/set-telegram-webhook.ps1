$ErrorActionPreference = "Stop"

function Convert-SecureToPlainText([System.Security.SecureString]$Value) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

$tokenSecure = Read-Host "Telegram Bot Token (ввод скрыт)" -AsSecureString
$secretSecure = Read-Host "TELEGRAM_WEBHOOK_SECRET из Supabase (ввод скрыт)" -AsSecureString
$botToken = Convert-SecureToPlainText $tokenSecure
$webhookSecret = Convert-SecureToPlainText $secretSecure

try {
    if ($botToken -notmatch '^\d+:[A-Za-z0-9_-]{20,}$') {
        throw "Неверный формат Bot Token."
    }
    if ($webhookSecret.Length -lt 32 -or $webhookSecret.Length -gt 256 -or $webhookSecret -notmatch '^[A-Za-z0-9_-]+$') {
        throw "Webhook secret должен содержать 32–256 символов: латинские буквы, цифры, дефис или подчёркивание."
    }

    $webhookUrl = "https://nagsldislvndtloinxfy.supabase.co/functions/v1/nova-telegram"
    $apiUrl = "https://api.telegram.org/bot" + $botToken + "/setWebhook"
    $body = @{
        url = $webhookUrl
        secret_token = $webhookSecret
        allowed_updates = @("message")
        drop_pending_updates = $false
    } | ConvertTo-Json -Depth 4

    try {
        $result = Invoke-RestMethod -Uri $apiUrl -Method Post -ContentType "application/json" -Body $body
    }
    catch {
        throw "Не удалось зарегистрировать webhook. Проверь Bot Token, секрет и подключение к интернету."
    }

    if ($result.ok -ne $true) {
        throw "Telegram не подтвердил регистрацию webhook."
    }

    Write-Host "Webhook MAVYREN AI Store успешно зарегистрирован." -ForegroundColor Green
}
finally {
    $botToken = $null
    $webhookSecret = $null
    $body = $null
    $apiUrl = $null
    $tokenSecure.Dispose()
    $secretSecure.Dispose()
}
