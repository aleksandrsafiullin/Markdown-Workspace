# Run on a clean Windows guest with its normal trust store. Do not import
# certificates from the release package. Obtain the publisher independently.
[CmdletBinding(DefaultParameterSetName='Installed')]
param(
    [Parameter(Mandatory)][string] $Installer,
    [Parameter(Mandatory,ParameterSetName='Preflight')][switch] $InstallerOnly,
    [Parameter(Mandatory,ParameterSetName='Installed')][string] $Application,
    [Parameter(Mandatory,ParameterSetName='Installed')][string] $Uninstaller,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string] $Publisher,
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string] $Thumbprint
)
$ErrorActionPreference = 'Stop'
$paths = @($Installer)
if (-not $InstallerOnly) { $paths += @($Application, $Uninstaller) }
$items = $paths | ForEach-Object {
    $item = Get-Item -LiteralPath $_
    if ($item.PSIsContainer -or $item.Extension -ne '.exe') {
        throw "Expected an executable file."
    }
    $item
}
$results = foreach ($item in $items) {
    $signature = Get-AuthenticodeSignature -LiteralPath $item.FullName
    $cert = $signature.SignerCertificate
    $name = if ($cert) {
        $cert.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    }
    $valid = $signature.Status -eq 'Valid' -and
        $signature.SignatureType -eq 'Authenticode' -and
        $null -ne $signature.TimeStamperCertificate -and
        (-not $Thumbprint -or $cert.Thumbprint -eq $Thumbprint) -and
        $name -ceq $Publisher
    [pscustomobject]@{
        File = $item.Name
        SHA256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
        Status = [string]$signature.Status
        Publisher = $name
        Thumbprint = $cert.Thumbprint
        TimestampAuthority = $signature.TimeStamperCertificate.Subject
        Accepted = $valid
    }
}
$results | ConvertTo-Json -Depth 3
if (@($results.SHA256 | Select-Object -Unique).Count -ne $paths.Count) {
    throw "Supply distinct installer, application and uninstaller binaries."
}
if (@($results | Where-Object { -not $_.Accepted }).Count -ne 0) {
    throw "Authenticode verification failed. Do not distribute these files."
}
