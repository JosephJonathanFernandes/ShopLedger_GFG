<#
.SYNOPSIS
  Canonical ShopLedger HTTP smoke test (single source of truth).

  Starts the server against a throwaway temp DB, verifies health, product
  listing, order creation (stock deducts), cancellation (stock restored),
  and analytics, then kills the server and deletes the temp DB.

  Usage:  powershell -File scripts/smoke.ps1 [-Port 3210] [-DbPath <path>]
  If SHOPLEDGER_PIN is set in the environment, mutating calls send it as
  the x-shop-pin header.
#>
param(
  [int]$Port = 3210,
  [string]$DbPath = (Join-Path $env:TEMP "shopledger-smoke-$PID.json")
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Base = "http://localhost:$Port"
$Headers = @{}
if ($env:SHOPLEDGER_PIN) { $Headers['x-shop-pin'] = $env:SHOPLEDGER_PIN }

function Assert-True([bool]$Cond, [string]$Msg) {
  if (-not $Cond) { throw "SMOKE FAILED: $Msg" }
  Write-Output "  ok: $Msg"
}

$proc = $null
try {
  Remove-Item $DbPath -ErrorAction SilentlyContinue
  $env:SHOPLEDGER_DB = $DbPath
  $env:PORT = [string]$Port
  $proc = Start-Process node -ArgumentList (Join-Path $Root 'server.js') -PassThru -NoNewWindow
  Start-Sleep -Seconds 2

  $health = Invoke-RestMethod "$Base/api/health"
  Assert-True ($health.ok -eq $true) "GET /api/health ok (version $($health.version))"

  $products = Invoke-RestMethod "$Base/api/products"
  $product = $products | Where-Object { $_.sellable -gt 2 } | Select-Object -First 1
  Assert-True ($null -ne $product) "GET /api/products returned a sellable item ($($product.sku))"

  $stockBefore = $product.stock
  $body = @{ items = @(@{ id = $product.id; qty = 1 }); paymentMode = 'cash' } | ConvertTo-Json -Depth 5
  $order = Invoke-RestMethod -Method Post -Uri "$Base/api/orders" -Headers $Headers -ContentType 'application/json' -Body $body
  Assert-True ($order.id -gt 0) "POST /api/orders created #$($order.id) total $($order.total)"

  $after = (Invoke-RestMethod "$Base/api/products?search=$($product.sku)")[0]
  Assert-True ($after.stock -eq ($stockBefore - 1)) "stock deducted ($stockBefore -> $($after.stock))"

  $cancelled = Invoke-RestMethod -Method Post -Uri "$Base/api/orders/$($order.id)/cancel" -Headers $Headers -ContentType 'application/json' -Body '{"reason":"smoke test"}'
  Assert-True ($cancelled.status -eq 'cancelled') "order cancelled"

  $restored = (Invoke-RestMethod "$Base/api/products?search=$($product.sku)")[0]
  Assert-True ($restored.stock -eq $stockBefore) "stock restored after cancel ($($restored.stock))"

  $analytics = Invoke-RestMethod "$Base/api/reports/analytics" -Headers $Headers
  Assert-True ($analytics.orderCount -ge 1) "GET /api/reports/analytics orders=$($analytics.orderCount) revenue=$($analytics.totalRevenue)"

  Write-Output "SMOKE PASSED"
} finally {
  if ($proc) { Stop-Process $proc.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item $DbPath -ErrorAction SilentlyContinue
  Remove-Item "$DbPath.tmp.json" -ErrorAction SilentlyContinue
}
