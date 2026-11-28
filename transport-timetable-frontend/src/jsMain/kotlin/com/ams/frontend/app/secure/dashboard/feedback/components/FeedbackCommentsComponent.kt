package com.ams.frontend.app.secure.dashboard.feedback.components

import com.ams.frontend.app.secure.dashboard.feedback.FeedbackService
import com.ams.frontend.base.components.formatFeedbackTimestamp
import com.ams.frontend.base.models.FeedbackComment
import com.ams.frontend.base.models.FeedbackStatus
import io.kvision.form.text.TextArea
import io.kvision.html.Div
import io.kvision.html.button
import io.kvision.html.div
import io.kvision.html.p
import io.kvision.html.span
import io.kvision.panel.SimplePanel

class FeedbackCommentsComponent(
    private val feedbackId: Long,
    private val feedbackStatus: FeedbackStatus,
) : SimplePanel() {
    private val commentsContainer = Div(className = "mb-3")
    private val commentInput = TextArea(rows = 3, value = "", label = "Add a comment")
    private val message = Div(className = "small mt-2")

    init {
        div(className = "mt-3") {
            add(commentsContainer)
            if (feedbackStatus == FeedbackStatus.RESOLVED) {
                add(Div(className = "alert alert-info mt-3") { content = "This feedback is resolved. Comments are disabled." })
            } else {
                add(commentInput)
                button(text = "Add Comment", className = "btn btn-sm btn-primary mt-2") {
                    onClick {
                        submitComment()
                    }
                }
                add(message)
            }
        }
        loadComments()
    }

    private fun loadComments() {
        FeedbackService.getComments(feedbackId).then { response ->
            showComments(response.data)
        }.catch {
            message.content = "Unable to load comments."
        }
    }

    private fun showComments(comments: List<FeedbackComment>) {
        commentsContainer.removeAll()
        if (comments.isEmpty()) {
            commentsContainer.add(Div(className = "text-muted small") { content = "No comments yet." })
            return
        }

        comments.forEach { comment ->
            val name =
                listOfNotNull(comment.user.firstName, comment.user.lastName)
                    .joinToString(" ")
                    .ifBlank { comment.user.email ?: "User" }
            commentsContainer.add(
                Div(className = "border-bottom py-2") {
                    span(className = "fw-semibold") { content = name }
                    span(className = "text-muted small ms-2") {
                        val timestamp = formatFeedbackTimestamp(comment.createdAt)
                        content = timestamp.display
                        setAttribute("title", timestamp.full)
                    }
                    p(className = "mb-1") { content = comment.content }
                },
            )
        }
    }

    private fun submitComment() {
        val content = commentInput.value?.trim().orEmpty()
        if (content.isEmpty() || content.length > 1000) {
            message.content = "Comments must contain 1 to 1000 characters."
            return
        }

        message.content = ""
        FeedbackService.createComment(feedbackId, content).then {
            commentInput.value = ""
            message.content = "Comment added."
            loadComments()
        }.catch {
            message.content = "Unable to add comment."
        }
    }
}
