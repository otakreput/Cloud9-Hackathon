# Kaggle GPU Training Guide

> **License Warning:** Per `stl-hackathon-2026-grid-starter/AGENTS.md`, GRID data and derived tables **must not** be published or shared publicly. If you upload `data_cache/player_rounds_features.parquet` to Kaggle, set the Kaggle Dataset visibility to **Private** and delete it after the hackathon ends.

## Steps
1. Run the local ETL & feature builder first (if not already cached):
   ```bash
   uv run python -m src.etl.extract_val
   uv run python -m src.run_pipeline
   ```
2. Upload `data_cache/player_rounds_features.parquet` (~30–50 MB) as a **Private** Kaggle Dataset.
3. Create a Kaggle Notebook with **Accelerator: GPU T4 x2** (or **P100**), attach your private dataset, and run `kaggle/train_kaggle_gpu.py`.
4. Download `kaggle_stage1_results.json` and `op_classifier_kaggle.pkl` from `/kaggle/working/`.
