# SILENTRA — Phase 6.0: Host Toolchain & Capability Report

## 1. Toolchain Inventory & Technical Details

This report provides technical details for each development, deployment, and testing tool on the Windows 11 host workstation.

---

## 2. Detailed Tool Inspection Records

### 2.1 Git for Windows
- **Binary Path**: `C:\Program Files\Git\cmd\git.exe`
- **Reported Version**: `git version 2.54.0.windows.1`
- **Capabilities**: Full version control, submodules, LF/CRLF translation, credential caching.
- **Operational Status**: `FULLY FUNCTIONAL`. Repository is clean on branch `main` at commit `fd1a948`.
- **Admin Privilege Required**: No.

### 2.2 Python Runtime & Virtual Environment
- **Global Python Binary**: `C:\Users\Beenit\AppData\Local\Programs\Python\Python314\python.exe`
- **Virtualenv Python Binary**: `c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\backend\.venv\Scripts\python.exe`
- **Reported Version**: `Python 3.14.5`
- **Installed Packages**: `fastapi`, `uvicorn`, `sqlalchemy`, `aiomqtt`, `asyncpg`, `aiosqlite`, `alembic`, `redis`, `pydantic`, `pytest`, `pytest-asyncio`, `pyyaml`.
- **Operational Status**: `FULLY FUNCTIONAL`. Passes all 184 backend tests (100%).
- **Admin Privilege Required**: No.

### 2.3 Node.js & npm Package Manager
- **Node.js Binary**: `C:\Program Files\nodejs\node.exe`
- **npm Binary**: `C:\Program Files\nodejs\npm.cmd`
- **Node Version**: `v24.20.0`
- **npm Version**: `11.19.0`
- **Capabilities**: TypeScript compilation (`tsc -b`), Vite bundling, JSX/TSX test runner (`tsx --test`).
- **Operational Status**: `FULLY FUNCTIONAL`. Frontend builds cleanly in 6.07s; passes all 138 unit tests.
- **Admin Privilege Required**: No.

### 2.4 OpenSSL Cryptographic Utilities
- **Binary Path**: `C:\Program Files\Git\usr\bin\openssl.exe`
- **Reported Version**: `OpenSSL 3.5.6 7 Apr 2026 (Library: OpenSSL 3.5.6 7 Apr 2026)`
- **Capabilities**: X.509 certificate generation, RSA/ECDSA key generation, random bytes generation (`openssl rand -hex 32`).
- **Operational Status**: `FULLY FUNCTIONAL` via Git subsystem path.
- **Admin Privilege Required**: No.

### 2.5 Windows Subsystem for Linux (WSL / WSL2)
- **Binary Path**: `C:\Windows\System32\wsl.exe`
- **Command Output**: `The Windows Subsystem for Linux is not installed. You can install by running 'wsl.exe --install'.`
- **Capabilities**: None currently.
- **Operational Status**: `NOT INSTALLED / BLOCKED`.
- **Admin Privilege Required**: **YES**. Enabling Virtual Machine Platform (`dism.exe /online /enable-feature /featurename:VirtualMachinePlatform`) and installing WSL2 kernel packages requires elevated administrative UAC credentials.

### 2.6 Docker Desktop / Docker Engine / Docker Compose
- **Command Output**: `The term 'docker' is not recognized as the name of a cmdlet, function, script file, or operable program.`
- **Capabilities**: None currently on Windows host.
- **Operational Status**: `NOT INSTALLED / BLOCKED BY ENVIRONMENT`.
- **Admin Privilege Required**: **YES**. Installing Docker Desktop installer (`Docker Desktop Installer.exe`) requires local Administrator rights to create Windows services, hypervisor switches, and Docker daemon named pipes (`//./pipe/docker_engine`).

### 2.7 Headless Rendering Engines (Chrome / Edge)
- **Google Chrome**: `C:\Program Files\Google\Chrome\Application\chrome.exe` (Version 134.x)
- **Microsoft Edge**: `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` (Version 134.x)
- **Capabilities**: Headless DOM rendering, WebGL 2.0 software rendering, full-page screenshot capture (`--screenshot`).
- **Operational Status**: `FULLY FUNCTIONAL`. Used in Phase 5.7 to capture all 8 verified production views.
- **Admin Privilege Required**: No.

---

## 3. Host Privilege & Execution Boundary Assessment

```
Current User: Beenit
Domain/Host : Beenit-PC
Privilege   : Standard User Token (Interactive User)
UAC Status  : UAC Elevation Required for System Changes
Policy Rule : DO NOT attempt privilege escalation, registry modification, or system-wide software installation.
```

The current host workstation is completely equipped for local Python backend development, Vite frontend bundling, and static validation. However, launching containerized services locally on this Windows OS requires external administrator elevation to enable WSL2 or Docker Desktop.
