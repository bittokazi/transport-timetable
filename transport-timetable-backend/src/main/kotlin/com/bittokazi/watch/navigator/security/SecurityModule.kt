package com.bittokazi.watch.navigator.security

import at.favre.lib.crypto.bcrypt.BCrypt
import com.auth0.jwk.JwkProviderBuilder
import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import com.auth0.jwt.interfaces.Claim
import com.auth0.jwt.interfaces.Payload
import com.bittokazi.ktor.auth.configureOauth2AuthorizationServer
import com.bittokazi.ktor.auth.database.OauthDatabaseConfiguration
import com.bittokazi.ktor.auth.services.*
import com.bittokazi.ktor.auth.services.providers.*
import com.bittokazi.ktor.auth.services.providers.database.*
import com.bittokazi.ktor.auth.services.providers.inmemory.OauthClientServiceInMemoryProvider
import com.bittokazi.ktor.auth.utils.getBaseUrl
import com.bittokazi.watch.navigator.persistence.entity.RoleEnum
import com.bittokazi.watch.navigator.persistence.repository.UserRepository
import com.bittokazi.watch.navigator.security.config.ClientConfiguration
import com.bittokazi.watch.navigator.security.config.JwtCustomizerImpl
import com.bittokazi.watch.navigator.security.config.LogoutActionCustomizerImpl
import com.bittokazi.watch.navigator.security.config.OauthConfig
import com.bittokazi.watch.navigator.security.config.OauthTemplateCustomizerImpl
import com.bittokazi.watch.navigator.security.config.SessionExtenderImpl
import com.bittokazi.watch.navigator.security.database.OauthDatabaseConfigurationImpl
import com.bittokazi.watch.navigator.security.entity.RoleScopeConfiguration
import com.bittokazi.watch.navigator.security.services.LoginService
import com.bittokazi.watch.navigator.security.services.OauthUserServiceImpl
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.auth.jwt.JWTPrincipal
import io.ktor.server.auth.jwt.jwt
import io.ktor.server.plugins.di.*
import io.ktor.server.plugins.requestvalidation.*
import io.ktor.server.response.respond
import java.net.URI
import java.util.Date
import java.util.UUID
import kotlin.collections.joinToString

fun Application.configureSecurityModule() {
    dependencies {
        provide(ClientConfiguration::class)
        provide<OauthConfig>(OauthConfig::class)
    }

    val clientConfiguration: ClientConfiguration by dependencies
    val oauthConfig: OauthConfig by dependencies
    val userRepository: UserRepository by dependencies

    if (oauthConfig.enabled) {
        dependencies {
            provide<OauthDatabaseConfiguration>(OauthDatabaseConfigurationImpl::class)
            provide<OauthClientService> {
                OauthClientServiceInMemoryProvider(
                    clientConfiguration.clients.map { client ->
                        OAuthClientDTO(
                            id = UUID.fromString(client.id),
                            consentRequired = client.consentRequired,
                            clientId = client.clientId,
                            clientSecret = BCrypt.withDefaults().hashToString(12, client.clientSecret.toCharArray()),
                            clientName = client.clientName,
                            clientType = client.clientType,
                            scopes = client.scopes,
                            redirectUris = client.redirectUris,
                            grantTypes = client.grantTypes,
                            accessTokenValidity = client.accessTokenValidity,
                            refreshTokenValidity = client.refreshTokenValidity,
                        )
                    }.toMutableList(),
                )
            }
            provide<OauthUserService>(OauthUserServiceImpl::class)
        }

        authentication {
            jwt {
                realm = "ktor-oauth-server"

                verifier(JwkProviderBuilder(URI.create("${oauthConfig.issuer}/.well-known/jwks.json").toURL()).build())

                validate { credential ->
                    if (credential.payload.issuer != this.getBaseUrl()) {
                        return@validate null
                    }

                    val basePrincipal = JWTPrincipal(credential.payload)

                    val newScopes = when (credential.payload.audience.toString()) {
                        "" -> credential.payload.claims["scopes"]?.toString()?.split(" ") ?: emptyList()
                        else -> {
                            val user = userRepository.findOneById(credential.payload.subject.toLong())
                            user?.roles?.first()?.roleKey?.let { roleKey ->
                                RoleScopeConfiguration
                                    .roles[RoleEnum.valueOf(roleKey)]?.map { it.name } ?: return@validate null
                            } ?: return@validate null
                        }
                    }

                    basePrincipal.withScopes(newScopes)
                }

                challenge { _, _ ->
                    call.respond(
                        HttpStatusCode.Unauthorized,
                        mapOf(
                            "message" to "Unauthorized",
                        ),
                    )
                }
            }
        }
        dependencies {
            provide<OauthAuthorizationCodeService>(OauthAuthorizationCodeServiceDatabaseProvider::class)
            provide<OauthTokenService>(OauthTokenServiceDatabaseProvider::class)
            provide<OauthConsentService>(OauthConsentServiceDatabaseProvider::class)
            provide<OauthDeviceCodeService>(OauthDeviceCodeServiceDatabaseProvider::class)

            provide<JwtTokenCustomizer>(JwtCustomizerImpl::class)
            provide(JwtVerifier::class)
            provide(SessionCustomizer::class)
            provide<TemplateCustomizer>(OauthTemplateCustomizerImpl::class)
            provide<TemplateCustomizerFactory>(DefaultTemplateCustomizerFactory::class)
            provide<OauthLoginOptionService<AuthenticatedUserSession>> {
                DefaultOauthLoginOptionService("/app/dashboard")
            }
            provide<OauthLogoutActionService>(LogoutActionCustomizerImpl::class)

            provide<SessionExtender>(SessionExtenderImpl::class)

            provide(LoginService::class)
        }

        configureOauth2AuthorizationServer(
            configureSerialization = false,
            defaultLoginRoutes = true,
            defaultAuthorizeRoute = true,
            defaultOidcRoute = true,
            defaultTokenRoute = true,
            defaultConsentRoute = true,
            configureForwardHeaderAndDefaultHeadersPlugin = false,
        )
    }

    install(RequestValidation)
}

fun JWTPrincipal.withScopes(
    scopes: Collection<String>,
    scopeClaimName: String = "scope",
): JWTPrincipal {
    val original = this.payload
    val scopeString = scopes.joinToString(" ")
    val scopeClaim: Claim = JWT.decode(
        JWT.create().withClaim(scopeClaimName, scopeString).sign(Algorithm.none())
    ).getClaim(scopeClaimName)

    val updatedPayload = object : Payload {
        override fun getIssuer(): String? = original.issuer
        override fun getSubject(): String? = original.subject
        override fun getAudience(): List<String> = original.audience
        override fun getExpiresAt(): Date? = original.expiresAt
        override fun getNotBefore(): Date? = original.notBefore
        override fun getIssuedAt(): Date? = original.issuedAt
        override fun getId(): String? = original.id
        override fun getClaim(name: String): Claim =
            if (name == scopeClaimName) scopeClaim else original.getClaim(name)
        override fun getClaims(): Map<String, Claim> =
            original.claims + (scopeClaimName to scopeClaim)
    }

    return JWTPrincipal(updatedPayload)
}
