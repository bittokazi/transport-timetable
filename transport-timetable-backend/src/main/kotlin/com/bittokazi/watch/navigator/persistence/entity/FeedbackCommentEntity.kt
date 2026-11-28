package com.bittokazi.watch.navigator.persistence.entity

import kotlinx.serialization.Serializable
import org.jetbrains.exposed.v1.core.Column
import org.jetbrains.exposed.v1.core.dao.id.EntityID
import org.jetbrains.exposed.v1.core.dao.id.LongIdTable
import org.jetbrains.exposed.v1.dao.LongEntity
import org.jetbrains.exposed.v1.dao.LongEntityClass
import org.jetbrains.exposed.v1.datetime.timestamp
import kotlin.time.Instant

@Serializable
data class FeedbackCommentData(
    val id: Long? = null,
    val user: UserData,
    val content: String,
    val createdAt: String?,
)

class FeedbackComment(id: EntityID<Long>) : LongEntity(id), DtoConverter<FeedbackCommentData> {
    companion object : LongEntityClass<FeedbackComment>(FeedbackComments)

    var feedback by Feedback referencedOn FeedbackComments.feedback
    var user by User referencedOn FeedbackComments.user
    var content by FeedbackComments.content
    var createdAt by FeedbackComments.createdAt

    override fun toDto(): FeedbackCommentData {
        return FeedbackCommentData(
            id = id.value,
            user = user.toData(false),
            content = content,
            createdAt = createdAt.toString(),
        )
    }
}

object FeedbackComments : LongIdTable("feedback_comment") {
    val feedback = reference("feedback_id", Feedbacks)
    val user = reference("user_id", Users)
    val content: Column<String> = varchar("content", length = 1000)
    val createdAt: Column<Instant> = timestamp("created_at")
}
