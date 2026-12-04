# RFI Tracker — Road Layer Progress Monitor

## Overview

RFI Tracker is a full-stack Quality Assurance / Quality Control (QA/QC) workflow and chainage-gated progress monitoring application for highway construction. Contractors request inspections on continuous chainage intervals (`km+mmm`), and the system enforces bottom-to-top structural layer prerequisites (`Embankment → Subgrade → GSB → WMM → DBM → BC`), curing wait periods, and non-overlapping active ranges. Site engineers inspect, approve, reject, or partially approve stretches—automatically splitting rejected sub-ranges into Draft revisions—while Project Managers monitor real-time strip maps, cumulative plan-vs-actual curves, and stalled stretches.

---

## How to Run

### 1. Start the Full Stack (Single Command)

```bash
cd rfi-tracker
cp .env.example .env
docker compose up --build