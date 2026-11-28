package com.ams.frontend.base.components

import kotlin.js.Date

data class FeedbackTimestamp(
    val display: String,
    val full: String,
)

fun formatFeedbackTimestamp(value: String?): FeedbackTimestamp {
    val timestamp = value?.trim().orEmpty()
    if (timestamp.isEmpty()) return FeedbackTimestamp("-", "-")

    val date = Date(timestamp)
    val timestampMillis = date.getTime()
    if (timestampMillis.isNaN()) return FeedbackTimestamp(timestamp, timestamp)

    val full =
        "${date.getHours().let { if (it % 12 == 0) 12 else it % 12 }}:" +
            "${date.getMinutes().toString().padStart(2, '0')}" +
            " ${if (date.getHours() < 12) "AM" else "PM"}, " +
            "${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}"

    val elapsedMillis = Date().getTime() - timestampMillis
    val display =
        when {
            elapsedMillis < 0 -> full
            elapsedMillis < MINUTE -> "Just now"
            elapsedMillis < HOUR -> "${(elapsedMillis / MINUTE).toInt()} minutes ago"
            elapsedMillis < DAY -> "${(elapsedMillis / HOUR).toInt()} hours ago"
            elapsedMillis < WEEK -> "${(elapsedMillis / DAY).toInt()} days ago"
            else -> full
        }

    return FeedbackTimestamp(display, full)
}

private const val MINUTE = 60_000.0
private const val HOUR = 60 * MINUTE
private const val DAY = 24 * HOUR
private const val WEEK = 7 * DAY

private val MONTHS =
    listOf(
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    )
