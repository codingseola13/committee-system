-- Optimization indexes. Kept separate so the performance test can measure
-- the same queries before and after these are added.
-- Note: InnoDB already creates one index per foreign key (assigned_to, committee_id, ...).
-- The baseline therefore includes those, and these indexes target what they miss.
USE committee_db;

-- Q-01 Overdue work list: unfinished tasks past their deadline, oldest first.
-- InnoDB appends the primary key to every secondary index, so this index is
-- really (due_date, task_id) and matches ORDER BY due_date, task_id exactly.
CREATE INDEX ix_tasks_due ON tasks (due_date);

-- Q-02 Committee backlog: one committee's tasks in one status due before a date
CREATE INDEX ix_tasks_committee_status_due ON tasks (committee_id, status, due_date);

-- Q-03 Review queue: how many submissions each committee still has to check
CREATE INDEX ix_tasks_review_committee ON tasks (review, committee_id);

ANALYZE TABLE tasks;
