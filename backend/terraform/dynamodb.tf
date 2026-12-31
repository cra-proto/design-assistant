# Table #1 - Projects
resource "aws_dynamodb_table" "projects" {
  name           = "${var.app_name}-projects"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "id"
  
  attribute {
    name = "id"
    type = "S"
  }
  
  attribute {
    name = "owner"
    type = "S"
  }
  
  attribute {
    name = "repo"
    type = "S"
  }
  
  # Global secondary index for querying all public projects
  global_secondary_index {
    name            = "owner-repo-index"
    hash_key        = "owner"
    range_key       = "repo"
    projection_type = "ALL"
  }
  
  # Enable point-in-time recovery for backups
  point_in_time_recovery {
    enabled = true
  }
  
  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}

# Table #2 - Usage statistics
resource "aws_dynamodb_table" "usage" {
  name         = "${var.app_name}-usage"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}

# Table #3 - AI prompt versions
resource "aws_dynamodb_table" "prompts" {
  name         = "${var.app_name}-prompts"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "promptHash"

  attribute {
    name = "promptHash"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}

# Table #4 - Pages (one item per page, soft-deleted when unpublished)
resource "aws_dynamodb_table" "pages" {
  name         = "${var.app_name}-pages"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "path"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "path"
    type = "S"
  }

  attribute {
    name = "unpublishedPk"
    type = "S"
  }

  attribute {
    name = "unpublishedAt"
    type = "S"
  }

  # Sparse index: only unpublished pages carry these attributes
  global_secondary_index {
    name            = "unpublished"
    hash_key        = "unpublishedPk"
    range_key       = "unpublishedAt"
    projection_type = "ALL"
  }

  attribute {
    name = "problemPk"
    type = "S"
  }
  attribute {
    name = "referrerCount"
    type = "N"
  }
  global_secondary_index {
    name            = "problems"
    hash_key        = "problemPk"
    range_key       = "referrerCount"
    projection_type = "ALL"
  }

  attribute {
    name = "orphanPk"
    type = "S"
  }
  global_secondary_index {
    name            = "orphans"
    hash_key        = "orphanPk"
    range_key       = "path"
    projection_type = "ALL"
  }

  attribute {
    name = "iaOrphanPk"
    type = "S"
  }
  global_secondary_index {
    name            = "iaOrphans"
    hash_key        = "iaOrphanPk"
    range_key       = "path"
    projection_type = "ALL"
  }

  # Keeps the unpublishedAt history, which can't be rebuilt by recrawling
  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}

# Table #5 - Referring Links (one item per edge; outgoing links, plus referrers via the GSI)
resource "aws_dynamodb_table" "links" {
  name         = "${var.app_name}-links"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "fromPath"
  range_key    = "kindTo"

  attribute {
    name = "fromPath"
    type = "S"
  }

  attribute {
    name = "kindTo"
    type = "S"
  }

  attribute {
    name = "toPath"
    type = "S"
  }

  attribute {
    name = "kindFrom"
    type = "S"
  }

  global_secondary_index {
    name            = "referrers"
    hash_key        = "toPath"
    range_key       = "kindFrom"
    projection_type    = "INCLUDE"
     non_key_attributes = ["texts", "links", "position"]
  }

  # No point-in-time recovery: edges can be rebuilt by recrawling

  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}

# Table #6 - Tasks (task metadata (sk = META) + task-page membership (sk = PAGE#<path>), synced from Airtable)
resource "aws_dynamodb_table" "tasks" {
  name         = "${var.app_name}-tasks"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "path"
    type = "S"
  }
  attribute {
    name = "listPk"
    type = "S"
  }
  attribute {
    name = "nameEN"
    type = "S"
  }

  # Page -> tasks (only membership items have path)
  global_secondary_index {
    name               = "byPath"
    hash_key           = "path"
    range_key          = "pk"
    projection_type    = "INCLUDE"
    non_key_attributes = ["taskId", "nameEN", "nameFR"]
  }

  # All tasks for the dropdown (only META items have listPk)
  global_secondary_index {
    name               = "taskList"
    hash_key           = "listPk"
    range_key          = "nameEN"
    projection_type    = "INCLUDE"
    non_key_attributes = ["taskId", "nameFR", "countEN", "countFR"]
  }

  # No point-in-time recovery: rebuilt from Airtable on every sync
  tags = {
    Environment = var.environment
    Project     = var.app_name
  }
}
