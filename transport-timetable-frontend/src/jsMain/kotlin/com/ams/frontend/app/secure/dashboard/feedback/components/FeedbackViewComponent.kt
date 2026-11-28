package com.ams.frontend.app.secure.dashboard.feedback.components

import com.ams.frontend.app.secure.dashboard.feedback.FeedbackService
import com.ams.frontend.base.AppEngine.APP_DASHBOARD_FEEDBACK_ROUTE
import com.ams.frontend.base.components.formatFeedbackTimestamp
import com.ams.frontend.base.models.Feedback
import com.bittokazi.kvision.spa.framework.base.common.SpaAppEngine
import io.kvision.html.Div
import io.kvision.html.button
import io.kvision.html.div
import io.kvision.html.h3
import io.kvision.html.p
import io.kvision.panel.SimplePanel

class FeedbackViewComponent(
    private val feedbackId: String,
) : SimplePanel() {
    private val feedbackContainer = Div()
    private val message = Div(className = "text-danger")

    init {
        div(className = "container") {
            button(text = "Back to feedback", className = "btn btn-outline-secondary mb-3") {
                onClick {
                    SpaAppEngine.routing.navigate(APP_DASHBOARD_FEEDBACK_ROUTE)
                }
            }
            add(message)
            add(feedbackContainer)
        }
        loadFeedback()
    }

    private fun loadFeedback() {
        val id = feedbackId.toLongOrNull()
        if (id == null) {
            message.content = "Invalid feedback ID."
            return
        }

        FeedbackService.getById(id).then { response ->
            showFeedback(response.data)
        }.catch {
            message.content = "Unable to load feedback."
        }
    }

    private fun showFeedback(feedback: Feedback) {
        message.content = ""
        feedbackContainer.removeAll()
        feedbackContainer.add(
            div(className = "card mb-4") {
                div(className = "card-body") {
                    h3(className = "card-title") { content = "Feedback #${feedback.id}" }
                    p(className = "text-muted mb-2") {
                        content = "From ${feedback.user.firstName.orEmpty()} ${feedback.user.lastName.orEmpty()} (${feedback.user.email.orEmpty()})"
                    }
                    p(className = "text-muted mb-2") { content = "Status: ${feedback.status}" }
                    p(className = "text-muted mb-3") {
                        val timestamp = formatFeedbackTimestamp(feedback.createdAt)
                        content = "Created: ${timestamp.display}"
                        setAttribute("title", timestamp.full)
                    }
                    p(className = "mb-0") { content = feedback.content }
                }
            },
        )
        feedbackContainer.add(FeedbackCommentsComponent(feedback.id ?: return, feedback.status))
    }
}
