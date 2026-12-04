# Free Cloud Deployment Guide (Neon + Render + Vercel)

Deploy the entire **RFI Tracker** stack to free cloud tiers in ~10 minutes:
1. **Neon** — Managed Serverless PostgreSQL 16
2. **Render** — Docker Web Service for the Node.js + Express backend
3. **Vercel** — Static CDN + SPA rewrite hosting for the React + Vite frontend
4. **Render (Final CORS Update)** — Lock `CORS_ORIGINS` to your live Vercel domain

> **Free-Tier Cold Start Note:** Render's free web service spins down after 15 minutes of inactivity. The first request after sleep takes **30–50 seconds** while the container wakes up; subsequent requests respond immediately.

---

## Step 1: Set Up PostgreSQL on Neon

1. Log in to [console.neon.tech](https://console.neon.tech) and click **New Project**.
2. Set Project Name to `rfi-tracker`, Postgres version **16**, and select a nearby region (e.g., AWS `ap-southeast-1` Singapore or `us-east-1`), then click **Create Project**.
3. On the **Connection Details** panel, select the **Pooled connection** or **Direct connection** string (`postgresql://...`) and copy it. It looks like:
   ```text
   postgresql://neondb_owner:xxxxxxxxxxxx@ep-cool-rain-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require