# Port Configuration Guide

This document explains the different port configurations used by The Logbook depending on your deployment method.

**The frontend never needs the backend's port.** `VITE_API_URL` is the relative
path `/api/v1` in every deployment: the compose files pass it as a fixed build
argument, and the browser sends API requests to the same origin it loaded the
page from. The frontend's nginx (in Docker) or the Vite dev server's proxy
(in native development) forwards `/api` to the backend. Changing a published
port therefore needs no frontend change — only `.env` and `ALLOWED_ORIGINS`.

## Port Configurations

### 1. **Unraid Deployment** (Recommended for Unraid users)

**Access Points:**

- **Frontend (Web UI)**: your public HTTPS URL; the reverse proxy forwards to port **7880** on the Unraid host
- **Backend API**: `/api/v1` at the same public HTTPS URL; port **7881** is published by default but should not be forwarded to the internet
- **API Documentation**: disabled in the production configuration
- **Public website** (the department's own, 404 until published): http://YOUR-UNRAID-IP:**7882** — see [PUBLIC_WEBSITE.md](./PUBLIC_WEBSITE.md)

**Configuration:**

```env
# In .env file
FRONTEND_PORT=7880
BACKEND_PORT=7881
```

**Why these ports?**

- Unraid uses ports 7880/7881 to avoid conflicts with other common services
- These ports are less likely to be blocked by firewalls
- Follows Unraid community conventions for custom applications

---

### 2. **Standard Docker Compose** (Default for Docker deployments)

**Access Points:**

- **Frontend (Web UI)**: http://localhost:**3000**
- **Backend API**: http://localhost:**3001**
- **API Documentation**: http://localhost:**3001/docs**
- **Public website** (the department's own, 404 until published): http://localhost:**3002** (`PUBLIC_SITE_PORT`) — see [PUBLIC_WEBSITE.md](./PUBLIC_WEBSITE.md)

**Configuration:**

```env
# In .env file
FRONTEND_PORT=3000
BACKEND_PORT=3001
```

With the production override (`docker-compose.prod.yml`), port 3001 is not
published on the host; reach the API through the frontend at
`/api/v1` on the frontend's public HTTPS origin.

**Why these ports?**

- Port 3000 is the standard for React development servers
- Port 3001 is commonly used for API servers
- These are Docker Compose defaults

---

### 3. **Native Development** (Without Docker)

**Access Points:**

- **Frontend (Vite Dev Server)**: http://localhost:**3000**
- **Backend API**: http://localhost:**3001**
- **API Documentation**: http://localhost:**3001/docs**

**Configuration:**

```env
# In frontend/.env file (the default from frontend/.env.example)
VITE_API_URL=/api/v1
```

The Vite dev proxy uses `http://localhost:3001` by default. To override it,
set `VITE_BACKEND_URL` in the shell environment that starts Vite, not in
`frontend/.env` or `frontend/.env.local`.

**Why these ports?**

- Port 3000 is set in `frontend/vite.config.ts` (`server.port`), replacing
  Vite's 5173 default
- Port 3001 is the configured backend API port
- These are used when running `npm run dev` and `uvicorn main:app --reload`

---

### 4. **Production with Nginx** (Enterprise deployments)

**Access Points:**

- **Frontend & Backend**: https://your-domain.com (**443**)
- **HTTP Redirect**: http://your-domain.com (**80**)

**Configuration:**

```env
# In .env when using docker-compose.proxy.yml
NGINX_HTTP_PORT=80
NGINX_HTTPS_PORT=443
```

**Why these ports?**

- Port 443 is standard for HTTPS
- Port 80 is standard for HTTP (redirects to HTTPS)
- Nginx acts as reverse proxy, internal services use 3000/3001

---

## Quick Reference Table

| Deployment         | Frontend Port | Backend Port  | Access URL              |
| ------------------ | ------------- | ------------- | ----------------------- |
| **Unraid**         | **7880**      | **7881**      | https://your-domain.com |
| Docker Compose     | 3000          | 3001          | http://localhost:3000   |
| Native Dev         | 3000          | 3001          | http://localhost:3000   |
| Production (Nginx) | 443           | Not published | https://your-domain.com |

---

## Changing Ports

### For Unraid:

1. Edit `/mnt/user/appdata/the-logbook/.env`:
   ```bash
   nano /mnt/user/appdata/the-logbook/.env
   ```
2. Set:
   ```env
   FRONTEND_PORT=7880
   BACKEND_PORT=7881
   ```
3. Restart containers:
   ```bash
   docker compose up -d
   ```

### For Docker Compose:

1. Edit `.env` in project root
2. Update `FRONTEND_PORT` and `BACKEND_PORT`
3. Update `ALLOWED_ORIGINS` (and `FRONTEND_URL`) if the frontend port changed
4. Apply: `docker compose up -d` (a `restart` keeps the old port mappings)

### For Native Development:

1. **Frontend**: Edit `vite.config.ts` to change port
2. **Backend**: To override the port in `npm run dev:backend`, run Uvicorn
   directly from `backend/` in the active Python environment:
   ```bash
   uvicorn main:app --reload --port 8000
   ```
3. If the backend port changed, start the frontend from the repository root
   with the new backend URL in Vite's process environment:
   ```bash
   VITE_BACKEND_URL=http://localhost:8000 npm run dev:frontend
   ```

---

## Database & Redis Ports

These are typically **internal only** (not exposed to host):

| Service       | Port | Published by default? | Configuration           |
| ------------- | ---- | --------------------- | ----------------------- |
| MySQL         | 3306 | No                    | Bundled Compose service |
| Redis         | 6379 | No                    | Bundled Compose service |
| Elasticsearch | 9200 | No                    | `with-search` profile   |
| MinIO API     | 9000 | No                    | `with-s3` profile       |
| MinIO Console | 9001 | No                    | `with-s3` profile       |

**Note**: For security, these ports should only be exposed if you need direct access for administration.

---

## Troubleshooting

### Port Already in Use

**Error**: `Error: bind: address already in use`

**Solution**:

1. Check what's using the port:

   ```bash
   # Linux/Mac
   sudo lsof -i :7880

   # Windows
   netstat -ano | findstr :7880
   ```

2. Either stop that service or change the port in `.env`

### Cannot Access Frontend/Backend

**Checklist**:

- ✅ Containers are running: `docker ps`
- ✅ Correct ports in `.env` files
- ✅ Firewall allows the ports
- ✅ `ALLOWED_ORIGINS` names the address you open the frontend at
- ✅ Using correct IP (localhost vs server IP)

### Unraid: Cannot Access from Other Devices

1. **Check the reverse proxy**: Verify that the public HTTPS hostname resolves
   and that the proxy forwards to port 7880 on the Unraid host.
2. **Update `ALLOWED_ORIGINS`** in `/mnt/user/appdata/the-logbook/.env` to the
   address the other devices open (no frontend rebuild is needed — the frontend
   calls the API on its own origin):
   ```env
   ALLOWED_ORIGINS=https://logbook.example.org
   FRONTEND_URL=https://logbook.example.org
   ```
3. **Apply it**:
   ```bash
   cd /mnt/user/appdata/the-logbook
   docker compose up -d
   ```

---

## CORS Configuration

Set `ALLOWED_ORIGINS` to the origin users open, even when the frontend and
API share one origin: the backend also uses this setting for trusted hosts.
Use the project root `.env` for Compose or `backend/.env` for native development.

```env
# For a local trial or native development
ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000

# For production, including Unraid
ALLOWED_ORIGINS=https://logbook.example.org
```

---

## Environment-Specific Configuration

Compose reads `.env` by default. If you keep a separate file such as
`.env.staging`, pass it explicitly (for example,
`docker compose --env-file .env.staging up -d`).

### Development (.env.development)

```env
FRONTEND_PORT=3000
BACKEND_PORT=3001
```

### Staging (.env.staging)

```env
FRONTEND_PORT=3000
BACKEND_PORT=3001
```

### Production (.env.production)

```env
NGINX_HTTP_PORT=80
NGINX_HTTPS_PORT=443
```

### Unraid (.env.unraid)

```env
FRONTEND_PORT=7880
BACKEND_PORT=7881
```

---

## Summary

- **Unraid**: Use ports **7880** (frontend) and **7881** (backend)
- **Docker Compose**: Use ports **3000** (frontend) and **3001** (backend)
- **Native Dev**: Use ports **3000** (frontend) and **3001** (backend)
- **Production**: Use ports **80/443** with Nginx reverse proxy

When changing ports, update `.env` and `ALLOWED_ORIGINS`; `VITE_API_URL` stays `/api/v1`.
