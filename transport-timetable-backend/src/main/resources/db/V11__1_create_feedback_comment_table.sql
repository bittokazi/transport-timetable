CREATE TABLE IF NOT EXISTS ${flyway:defaultSchema}.feedback_comment (
    id SERIAL NOT NULL,
    feedback_id int8 NOT NULL,
    user_id int8 NOT NULL,
    content varchar(1000) NOT NULL,
    created_at timestamp NOT NULL,
    CONSTRAINT feedback_comment_pkey PRIMARY KEY (id),
    CONSTRAINT feedback_comment_feedback_fkey FOREIGN KEY (feedback_id)
        REFERENCES ${flyway:defaultSchema}.feedback(id)
);

CREATE INDEX IF NOT EXISTS feedback_comment_feedback_id_idx
    ON ${flyway:defaultSchema}.feedback_comment(feedback_id);
