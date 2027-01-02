ALTER TABLE `goals` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `goals` ADD `worker_agent` text;--> statement-breakpoint
ALTER TABLE `worker_runs` ADD `agent` text DEFAULT 'claude' NOT NULL;