CREATE DATABASE IF NOT EXISTS statesync_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE statesync_db;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS devices (
  id VARCHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  label VARCHAR(120) NOT NULL,
  device_type ENUM('laptop', 'tablet', 'desktop', 'mobile') NOT NULL DEFAULT 'laptop',
  last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_devices_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS workspaces (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  owner_id INT NOT NULL,
  current_revision INT NOT NULL DEFAULT 1,
  published_data JSON NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_workspaces_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS workspace_permissions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  workspace_id VARCHAR(64) NOT NULL,
  user_id INT NOT NULL,
  role ENUM('owner', 'editor', 'viewer') NOT NULL DEFAULT 'editor',
  UNIQUE KEY uq_ws_user (workspace_id, user_id),
  CONSTRAINT fk_perm_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_perm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS state_snapshots (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  workspace_id VARCHAR(64) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL,
  workflow_stage INT NOT NULL DEFAULT 1,
  operational_state JSON NOT NULL,
  summary_text VARCHAR(500) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ws_rev (workspace_id, revision),
  CONSTRAINT fk_snap_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_snap_dev FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS state_operations (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  workspace_id VARCHAR(64) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  base_revision INT NOT NULL,
  result_revision INT NOT NULL,
  path VARCHAR(160) NOT NULL,
  old_value JSON NULL,
  new_value JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ops_ws_rev (workspace_id, result_revision),
  CONSTRAINT fk_ops_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_ops_dev FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS conflict_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  workspace_id VARCHAR(64) NOT NULL,
  winning_device_id VARCHAR(64) NOT NULL,
  losing_device_id VARCHAR(64) NOT NULL,
  field_path VARCHAR(160) NOT NULL,
  local_payload JSON NULL,
  remote_payload JSON NULL,
  resolved_payload JSON NULL,
  resolution_strategy ENUM('auto_merge', 'keep_local', 'keep_remote', 'custom_merge') NOT NULL,
  resolved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_conf_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
) ENGINE=InnoDB;
