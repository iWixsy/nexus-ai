$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security

$rawInput = [Console]::In.ReadLine()
if ([string]::IsNullOrWhiteSpace($rawInput)) {
  throw 'Empty stdin payload'
}

$req = $rawInput | ConvertFrom-Json
$entropy = [System.Text.Encoding]::UTF8.GetBytes('NEXUS-AI-DPAPI-VAULT-V1')
$dataBytes = [System.Convert]::FromBase64String([string]$req.payloadB64)
$outBytes = $null

try {
  if ($req.mode -eq 'protect') {
    $outBytes = [System.Security.Cryptography.ProtectedData]::Protect(
      $dataBytes,
      $entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
  } elseif ($req.mode -eq 'unprotect') {
    $outBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
      $dataBytes,
      $entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
  } else {
    throw "Unsupported DPAPI mode: $($req.mode)"
  }

  $res = @{ ok = $true; resultB64 = [System.Convert]::ToBase64String($outBytes) } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($res)
} finally {
  if ($null -ne $dataBytes) { [Array]::Clear($dataBytes, 0, $dataBytes.Length) }
  if ($null -ne $outBytes) { [Array]::Clear($outBytes, 0, $outBytes.Length) }
}
exit 0
