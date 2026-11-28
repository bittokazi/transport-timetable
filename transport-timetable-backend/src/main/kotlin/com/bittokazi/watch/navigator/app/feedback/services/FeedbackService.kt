package com.bittokazi.watch.navigator.app.feedback.services

import com.bittokazi.watch.navigator.mail.config.MailConfig
import com.bittokazi.watch.navigator.mail.services.MailGeneratorService
import com.bittokazi.watch.navigator.mail.services.MailService
import com.bittokazi.watch.navigator.persistence.entity.CallResult
import com.bittokazi.watch.navigator.persistence.entity.FeedbackCommentData
import com.bittokazi.watch.navigator.persistence.entity.FeedbackData
import com.bittokazi.watch.navigator.persistence.entity.FeedbackStatus
import com.bittokazi.watch.navigator.persistence.entity.PaginatedResponse
import com.bittokazi.watch.navigator.persistence.entity.PaginationRequest
import com.bittokazi.watch.navigator.persistence.entity.RoleEnum
import com.bittokazi.watch.navigator.persistence.repository.FeedbackRepository
import com.bittokazi.watch.navigator.persistence.repository.UserRepository
import io.ktor.server.application.ApplicationCall
import io.ktor.server.auth.jwt.JWTPrincipal
import io.ktor.server.auth.principal
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.slf4j.Logger
import org.slf4j.LoggerFactory

interface FeedbackService {
    fun create(call: ApplicationCall, content: String): CallResult<FeedbackData, FeedbackServiceError>

    fun findAll(
        call: ApplicationCall,
        paginationRequest: PaginationRequest,
    ): PaginatedResponse<FeedbackData>

    fun findById(call: ApplicationCall, id: Long): CallResult<FeedbackData, FeedbackServiceError>

    fun findComments(
        call: ApplicationCall,
        feedbackId: Long,
    ): CallResult<List<FeedbackCommentData>, FeedbackServiceError>

    fun createComment(
        call: ApplicationCall,
        feedbackId: Long,
        content: String,
    ): CallResult<FeedbackCommentData, FeedbackServiceError>

    fun resolve(call: ApplicationCall, id: Long): CallResult<FeedbackData, FeedbackServiceError>
}

class DefaultFeedbackService(
    private val feedbackRepository: FeedbackRepository,
    private val userRepository: UserRepository,
    private val mailService: MailService,
    private val mailGeneratorService: MailGeneratorService,
    private val mailConfig: MailConfig,
) : FeedbackService {
    val log: Logger = LoggerFactory.getLogger(javaClass)

    override fun create(
        call: ApplicationCall,
        content: String,
    ): CallResult<FeedbackData, FeedbackServiceError> {
        val trimmed = content.trim()
        if (trimmed.isEmpty() || trimmed.length > 1000) {
            return CallResult.Failure(FeedbackServiceError.UNPROCESSABLE_ENTITY)
        }

        val userId = call.principal<JWTPrincipal>()?.subject?.toLongOrNull()
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)

        val feedback = feedbackRepository.create(userId, trimmed)
        sendFeedbackCreatedNotification(feedback)
        return CallResult.Success(feedback)
    }

    override fun findAll(
        call: ApplicationCall,
        paginationRequest: PaginationRequest
    ): PaginatedResponse<FeedbackData> {
        return when (val principal = call.principal<JWTPrincipal>()) {
            is JWTPrincipal -> {
                val user = userRepository.findOneById(principal.subject?.toLongOrNull() ?: -1L)

                when (user?.roles?.first()?.roleKey) {
                    RoleEnum.ROLE_USER.name -> {
                        paginationRequest.query = "userId=${user.id}"
                        feedbackRepository.findAll(paginationRequest)
                    }
                    else -> feedbackRepository.findAll(paginationRequest)
                }
            }

            null -> feedbackRepository.findAll(paginationRequest)
        }
    }

    override fun findById(
        call: ApplicationCall,
        id: Long,
    ): CallResult<FeedbackData, FeedbackServiceError> {
        val userId = call.principal<JWTPrincipal>()?.subject?.toLongOrNull()
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        val feedback = feedbackRepository.findById(id)
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        if (!userRepository.isSuperAdmin(userId) && feedback.user.id != userId) {
            return CallResult.Failure(FeedbackServiceError.FORBIDDEN)
        }
        return CallResult.Success(feedback)
    }

    override fun findComments(
        call: ApplicationCall,
        feedbackId: Long,
    ): CallResult<List<FeedbackCommentData>, FeedbackServiceError> {
        val userId = call.principal<JWTPrincipal>()?.subject?.toLongOrNull()
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        val feedback = feedbackRepository.findById(feedbackId)
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        if (!userRepository.isSuperAdmin(userId) && feedback.user.id != userId) {
            return CallResult.Failure(FeedbackServiceError.FORBIDDEN)
        }
        return CallResult.Success(feedbackRepository.findComments(feedbackId))
    }

    override fun createComment(
        call: ApplicationCall,
        feedbackId: Long,
        content: String,
    ): CallResult<FeedbackCommentData, FeedbackServiceError> {
        val trimmed = content.trim()
        if (trimmed.isEmpty() || trimmed.length > 1000) {
            return CallResult.Failure(FeedbackServiceError.UNPROCESSABLE_ENTITY)
        }

        val userId = call.principal<JWTPrincipal>()?.subject?.toLongOrNull()
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        val feedback = feedbackRepository.findById(feedbackId)
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)
        if (feedback.status == FeedbackStatus.RESOLVED) {
            return CallResult.Failure(FeedbackServiceError.UNPROCESSABLE_ENTITY)
        }
        val isSuperAdmin = userRepository.isSuperAdmin(userId)
        if (!isSuperAdmin && feedback.user.id != userId) {
            return CallResult.Failure(FeedbackServiceError.FORBIDDEN)
        }

        val comment = feedbackRepository.createComment(feedbackId, userId, trimmed)
            ?: return CallResult.Failure(FeedbackServiceError.NOT_FOUND)

        sendCommentNotification(feedback, comment, isSuperAdmin)
        return CallResult.Success(comment)
    }

    private fun sendFeedbackCreatedNotification(feedback: FeedbackData) {
        val authorName =
            "${feedback.user.firstName} ${feedback.user.lastName}"
                .trim()
                .ifEmpty { feedback.user.email }
        val body = mailGeneratorService.generateFeedbackCreatedMail(feedback, authorName)

        userRepository.findSuperAdminEmails().forEach { recipient ->
            CoroutineScope(Dispatchers.IO).launch {
                mailService.sendMail(
                    recipient,
                    mailConfig.from,
                    "New feedback #${feedback.id}",
                    body,
                )
            }
        }
    }

    private fun sendCommentNotification(
        feedback: FeedbackData,
        comment: FeedbackCommentData,
        isSuperAdmin: Boolean,
    ) {
        val recipients =
            if (isSuperAdmin) {
                listOf(feedback.user.email)
            } else {
                userRepository.findSuperAdminEmails()
            }
        val subject =
            if (isSuperAdmin) {
                "New comment on your feedback"
            } else {
                "New comment on feedback #${feedback.id}"
            }
        val body = mailGeneratorService.generateFeedbackCommentMail(feedback, comment)

        recipients.forEach { recipient ->
            CoroutineScope(Dispatchers.IO).launch {
                mailService.sendMail(
                    recipient,
                    mailConfig.from,
                    subject,
                    body,
                )
            }
        }
    }

    override fun resolve(
        call: ApplicationCall,
        id: Long,
    ): CallResult<FeedbackData, FeedbackServiceError> {
        return when (feedbackRepository.findById(id)) {
            null -> CallResult.Failure(FeedbackServiceError.NOT_FOUND)
            else -> {
                feedbackRepository.resolve(id)?.let { CallResult.Success(it) }
                    ?: CallResult.Failure(FeedbackServiceError.NOT_FOUND)
            }
        }
    }
}

enum class FeedbackServiceError {
    NOT_FOUND,
    FORBIDDEN,
    UNPROCESSABLE_ENTITY,
}
