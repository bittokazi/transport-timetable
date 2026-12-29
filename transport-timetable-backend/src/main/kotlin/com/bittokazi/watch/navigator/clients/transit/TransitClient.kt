package com.bittokazi.watch.navigator.clients.transit

import com.bittokazi.watch.navigator.clients.common.createClientLogging
import com.bittokazi.watch.navigator.persistence.entity.CallResult
import com.bittokazi.watch.navigator.persistence.entity.MotisItineraryResponse
import com.bittokazi.watch.navigator.persistence.entity.MotisLocation
import com.bittokazi.watch.navigator.persistence.entity.PlaceResponse
import com.bittokazi.watch.navigator.persistence.entity.Station
import com.bittokazi.watch.navigator.persistence.entity.Stop
import com.bittokazi.watch.navigator.persistence.entity.StopResponse
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.appendPathSegments
import io.ktor.http.encodeURLPath
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.plugins.di.annotations.Property
import kotlinx.serialization.json.Json
import org.slf4j.Logger
import org.slf4j.LoggerFactory
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

object TransitTimeParser {
    private val defaultZone: ZoneId = ZoneId.of("Europe/Berlin")

    fun parseToInstant(raw: String?): Instant? {
        if (raw.isNullOrBlank()) return null

        val decoded = decodeUrlIfNeeded(raw.trim())

        // 1. UTC instant (e.g. 2026-12-29T13:36:00Z)
        runCatching { return Instant.parse(decoded) }

        // 2. OffsetDateTime (e.g. 2026-12-29T14:36:00+01:00)
        runCatching { return OffsetDateTime.parse(decoded, DateTimeFormatter.ISO_OFFSET_DATE_TIME).toInstant() }

        // 3. ZonedDateTime (e.g. 2026-12-29T14:36:00+01:00[Europe/Berlin])
        runCatching { return ZonedDateTime.parse(decoded, DateTimeFormatter.ISO_DATE_TIME).toInstant() }

        // 4. Fallback for bare local timestamps without zone/offset
        runCatching {
            val withoutZone = decoded.substringBefore('[').substringBefore('+')
            return LocalDateTime.parse(withoutZone, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
                .atZone(defaultZone)
                .toInstant()
        }

        return null
    }

    private fun decodeUrlIfNeeded(value: String): String {
        if (!value.contains('%')) return value
        return runCatching { URLDecoder.decode(value, StandardCharsets.UTF_8.name()) }.getOrDefault(value)
    }
}

class TransitClient(
    val transitClientConfig: TransitClientConfig,
) {
    val log: Logger = LoggerFactory.getLogger(javaClass)

    private val httpClient: HttpClient =
        HttpClient(CIO) {
            install(ContentNegotiation) {
                json(
                    Json {
                        ignoreUnknownKeys = true
                    },
                )
            }
            install(createClientLogging("Custom${javaClass.name}Logging", log))
        }

    init {
        log.info("[TransitClient] -> created")
    }

    suspend fun search(query: String): CallResult<List<PlaceResponse>, TransitClientErrorCode> {
        return try {
            val encodedQuery = query.encodeURLPath()
            val url = "${transitClientConfig.baseUrl}/geocode?text=$encodedQuery"
            val response = httpClient.get(url) {
                header(HttpHeaders.UserAgent, "Transport Timetable, v1, bitto.kazi@gmail.com")
            }

            when (response.status) {
                HttpStatusCode.OK -> {
                    val data: List<MotisLocation> = response.body()
                    CallResult.Success(data.map { mapLocationToOTP(it) })
                }
                else -> {
                    log.error("Transit search failed with status: ${response.status}")
                    CallResult.Failure(TransitClientErrorCode.SERVICE_ERROR)
                }
            }
        } catch (e: Exception) {
            log.error("Transit search error:", e)
            CallResult.Failure(TransitClientErrorCode.REQUEST_ERROR, cause = e)
        }
    }

    suspend fun plan(
        fromPlace: String,
        toPlace: String,
        numItineraries: Int = 5,
        time: String? = null,
        arriveBy: String? = "false",
    ): CallResult<MotisItineraryResponse, TransitClientErrorCode> {
        return try {
            val normalizedTime = normalizeTimeParam(time)
            val forcedArriveBy = "false"

            val response = httpClient.get(transitClientConfig.baseUrl) {
                url {
                    appendPathSegments("plan")
                    parameter("fromPlace", fromPlace)
                    parameter("toPlace", toPlace)
                    parameter("numItineraries", numItineraries)
                    parameter("detailedLegs", "false")
                    parameter("arriveBy", forcedArriveBy)
                    if (normalizedTime != null) {
                        parameter("time", normalizedTime)
                    }
                }
                header(HttpHeaders.UserAgent, "Transport Timetable, v1, bitto.kazi@gmail.com")
                log.info("MOTIS PLAN URL: {}", url.buildString())
            }

            when (response.status) {
                HttpStatusCode.OK -> CallResult.Success(response.body<MotisItineraryResponse>())
                HttpStatusCode.NotFound -> {
                    val bodyText = runCatching { response.body<String>() }.getOrDefault("")
                    log.warn("Transit plan returned 404 Not Found: {}", bodyText)
                    if (bodyText.contains("Could not find timetable location", ignoreCase = true)) {
                        CallResult.Failure(TransitClientErrorCode.INVALID_LOCATION)
                    } else {
                        CallResult.Failure(TransitClientErrorCode.SERVICE_ERROR)
                    }
                }
                else -> {
                    val bodyText = runCatching { response.body<String>() }.getOrDefault("")
                    log.error("Transit plan failed with status: ${response.status}, {}", bodyText)
                    CallResult.Failure(TransitClientErrorCode.SERVICE_ERROR)
                }
            }
        } catch (e: Exception) {
            log.error("Transit plan error:", e)
            CallResult.Failure(TransitClientErrorCode.REQUEST_ERROR, cause = e)
        }
    }

    private fun normalizeTimeParam(time: String?): String? {
        if (time.isNullOrBlank()) return null
        val instant = TransitTimeParser.parseToInstant(time)
        if (instant == null) {
            log.warn("Ignoring unparseable transit time parameter: {}", time)
            return null
        }
        return instant.toString()
    }

    private fun mapLocationToOTP(loc: MotisLocation): PlaceResponse {
        val (id, name, lat, lon) = when (val station = loc.station) {
            is Station -> Quad(
                station.id,
                station.name ?: "Unknown",
                station.latitude ?: station.coord?.lat,
                station.longitude ?: station.coord?.lon,
            )
            else -> when (val stop = loc.stop) {
                is Stop -> Quad(
                    stop.id,
                    stop.name ?: "Unknown",
                    stop.latitude ?: stop.coord?.lat,
                    stop.longitude ?: stop.coord?.lon,
                )
                else -> Quad(
                    loc.id,
                    loc.name ?: "Unknown",
                    loc.latitude ?: loc.lat,
                    loc.longitude ?: loc.lon,
                )
            }
        }

        return PlaceResponse(
            id = id,
            name = name,
            lat = lat,
            lon = lon,
            stops = listOf(
                StopResponse(
                    gtfsId = id,
                    name = name,
                    code = id,
                    lat = lat,
                    lon = lon,
                ),
            ),
        )
    }

    private data class Quad(val id: String?, val name: String, val lat: Double?, val lon: Double?)
}

data class TransitClientConfig(
    @Property("transit-client-config.enabled") val enabled: Boolean,
    @Property("transit-client-config.base-url") val baseUrl: String,
)

enum class TransitClientErrorCode {
    SERVICE_ERROR,
    REQUEST_ERROR,
    INVALID_LOCATION,
}
